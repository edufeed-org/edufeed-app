/**
 * Relay Selection Service - NIP-65 implementation
 * Manages relay list fetching, caching, and selection for outbox model
 */
import { SvelteSet } from 'svelte/reactivity';
import { eventStore } from '$lib/stores/nostr-infrastructure.svelte.js';
import { runtimeConfig } from '$lib/stores/config.svelte.js';
import { RelayListModel } from '$lib/models/relay-list-model.js';
import { addressLoader } from '$lib/loaders/base.js';

/**
 * Get relay list lookup relays from runtime config
 * @returns {string[]}
 */
function getLookupRelays() {
  return runtimeConfig.relayListLookupRelays || [];
}

/**
 * Get default/fallback relays from runtime config
 * Used for users without kind 10002 relay list
 * @returns {string[]}
 */
export function getDefaultRelays() {
  return runtimeConfig.fallbackRelays || [];
}

// Cache for relay lists (pubkey -> { writeRelays, readRelays, fetchedAt })
/** @type {Map<string, {writeRelays: string[], readRelays: string[], fetchedAt: number}>} */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- lookup cache, nothing renders from it
const relayListCache = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// Confirmed absences (lookup relays EOSEd, no list), pubkey -> time. Without
// it an account that has no list costs a full lookup round on every call.
// Short on purpose: a list published elsewhere is picked up a minute later.
/** @type {Map<string, number>} */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- lookup cache, nothing renders from it
const absentAt = new Map();
const ABSENT_TTL = 60 * 1000;

// Hard cap for the kind 10002 lookup. With completion-aware resolution the
// healthy paths settle at model-emission (instant when cached/prefetched) or
// loader EOSE (confirmed absence) — this cap only bites when lookup relays
// hang, and it is logged because the caller will silently fall back to
// fallbackRelays, misrouting the publish (2026-07-16 incident).
const FETCH_RELAY_LIST_TIMEOUT = 8_000;

/**
 * Fetch relay list for a pubkey (with caching), reporting *why* it came back
 * empty.
 *
 * Resolution order: cached entry → model emission (kind 10002 already in or
 * arriving into EventStore) → loader completion with nothing found (confirmed
 * absence, resolves fast) → hard timeout (warns).
 *
 * Routing decisions only care about the list, so most callers want the plain
 * `fetchRelayList`. The outcome matters when the caller would *write* on the
 * strength of an empty answer: 'absent' means the lookup relays said so, while
 * 'unknown' means they hung or errored — publishing a default list on 'unknown'
 * would supersede a real one we simply never saw.
 *
 * @param {string} pubkey - User's public key
 * @returns {Promise<{relayList: {writeRelays: string[], readRelays: string[]} | null, outcome: 'found' | 'absent' | 'unknown'}>}
 */
export async function fetchRelayListResolution(pubkey) {
  // Check cache
  const cached = relayListCache.get(pubkey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL) {
    return { relayList: cached, outcome: 'found' };
  }
  if (cached) relayListCache.delete(pubkey);

  // Fetch from relays
  return new Promise((resolve) => {
    let resolved = false;
    /** @type {import('rxjs').Subscription | undefined} */
    let subscription;
    /** @type {import('rxjs').Subscription | undefined} */
    let loaderSub;

    /**
     * A list always settles as 'found'; `outcome` only distinguishes *why*
     * there is none, so it is required exactly when relayList is null.
     *
     * @param {{writeRelays: string[], readRelays: string[]} | null} relayList
     * @param {'absent' | 'unknown'} [outcome]
     */
    const settle = (relayList, outcome) => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timeout);
      // Defer teardown: settle() can fire synchronously inside subscribe(),
      // before the subscription variables are assigned.
      queueMicrotask(() => {
        subscription?.unsubscribe();
        loaderSub?.unsubscribe();
      });
      if (relayList) {
        /** @type {any} */
        const cacheEntry = { ...relayList, fetchedAt: Date.now() };
        relayListCache.set(pubkey, cacheEntry);
        resolve({ relayList: cacheEntry, outcome: 'found' });
      } else {
        // Default to the conservative verdict: an unlabelled empty settle is
        // not proof of absence, and write-path callers must not backfill on it.
        if (outcome === 'absent') absentAt.set(pubkey, Date.now());
        resolve({ relayList: null, outcome: outcome || 'unknown' });
      }
    };

    const timeout = setTimeout(() => {
      console.warn(
        `[relay-service] kind 10002 lookup timed out for ${pubkey.slice(0, 8)}… — ` +
          'callers will fall back to default relays'
      );
      settle(null, 'unknown');
    }, FETCH_RELAY_LIST_TIMEOUT);

    // Emits synchronously when the 10002 is already in EventStore (IDB
    // warm-up or login prefetch) — the common fast path. The cast sidesteps
    // the applesauce model-constructor type mismatch (formatting-stable,
    // unlike a line-based @ts-ignore).
    const model$ = /** @type {any} */ (eventStore).model(RelayListModel, pubkey);
    subscription = model$.subscribe((/** @type {any} */ relayList) => {
      if (relayList) {
        settle(relayList);
      }
    });

    // Loader completion = lookup relays EOSEd. If the model produced nothing
    // by then, the pubkey has no kind 10002 (the legit new-user case) —
    // resolve fast instead of burning the timeout.
    // addressLoader (unlike a timeline loader) completes after its
    // cache→relays→lookup sequence — measured ~1.3s for a confirmed miss —
    // and dedupes concurrent requests for the same pointer.
    // Checked after the model: a list that reached the store meanwhile wins.
    if (!resolved && Date.now() - (absentAt.get(pubkey) ?? 0) < ABSENT_TTL) settle(null, 'absent');

    if (!resolved) {
      loaderSub = addressLoader({ kind: 10002, pubkey, relays: getLookupRelays() }).subscribe({
        complete: () => settle(null, 'absent'),
        error: (/** @type {unknown} */ err) => {
          console.warn(
            `[relay-service] kind 10002 lookup errored for ${pubkey.slice(0, 8)}… — falling back to default relays`,
            err
          );
          settle(null, 'unknown');
        }
      });
    }
  });
}

/**
 * Fetch relay list for a pubkey (with caching). Null means "no list to route
 * with", whether that was confirmed or merely not answered in time — see
 * `fetchRelayListResolution` when the difference matters.
 *
 * @param {string} pubkey - User's public key
 * @returns {Promise<{writeRelays: string[], readRelays: string[]} | null>}
 */
export async function fetchRelayList(pubkey) {
  const { relayList } = await fetchRelayListResolution(pubkey);
  return relayList;
}

/**
 * Get write relays for a user (used when downloading events FROM that user)
 * Falls back to defaultRelays if no relay list found
 * @param {string} pubkey - User's public key
 * @returns {Promise<string[]>}
 */
export async function getWriteRelays(pubkey) {
  const relayList = await fetchRelayList(pubkey);
  if (relayList && relayList.writeRelays.length > 0) {
    return relayList.writeRelays;
  }
  return getDefaultRelays();
}

/**
 * Get read relays for a user (used when publishing events ABOUT that user)
 * Falls back to defaultRelays if no relay list found
 * @param {string} pubkey - User's public key
 * @returns {Promise<string[]>}
 */
export async function getReadRelays(pubkey) {
  const relayList = await fetchRelayList(pubkey);
  if (relayList && relayList.readRelays.length > 0) {
    return relayList.readRelays;
  }
  return getDefaultRelays();
}

/**
 * Get primary write relay for a user (for relay hints in tags)
 * @param {string} pubkey - User's public key
 * @returns {Promise<string>}
 */
export async function getPrimaryWriteRelay(pubkey) {
  const relayList = await fetchRelayList(pubkey);
  if (relayList && relayList.writeRelays.length > 0) {
    return relayList.writeRelays[0];
  }
  return getDefaultRelays()[0];
}

/**
 * Calculate publish relays for outbox model
 * Sends to: author's write relays + all tagged users' read relays
 * @param {string} authorPubkey - Event author's public key
 * @param {string[]} taggedPubkeys - Array of pubkeys tagged in the event
 * @returns {Promise<string[]>}
 */
export async function getPublishRelays(authorPubkey, taggedPubkeys = []) {
  const relaySet = new SvelteSet();

  // Add author's write relays
  const authorRelays = await getWriteRelays(authorPubkey);
  authorRelays.forEach((r) => relaySet.add(r));

  // Tagged users' read relays: two reachable ones per user, shared ones first
  if (taggedPubkeys.length > 0) {
    const users = await Promise.all(
      taggedPubkeys.map(async (pubkey) => ({ pubkey, relays: await getReadRelays(pubkey) }))
    );
    // loaded on use: keeps the pool's liveness tracker out of this module's static graph
    const { selectRelaysForUsers } = await import('$lib/helpers/inbox-relay-selection.js');
    selectRelaysForUsers(users).forEach((r) => relaySet.add(r));
  }

  return Array.from(relaySet);
}

/**
 * Clear cache (for testing or forced refresh)
 */
export function clearRelayListCache() {
  relayListCache.clear();
  absentAt.clear();
}

/**
 * Invalidate cache for a specific pubkey (after saving new relay list)
 * @param {string} pubkey - User's public key
 */
export function invalidateRelayListCache(pubkey) {
  relayListCache.delete(pubkey);
}

/**
 * Get relay list lookup relays (for infrastructure)
 * @returns {string[]}
 */
export function getRelayListLookupRelays() {
  return getLookupRelays();
}
