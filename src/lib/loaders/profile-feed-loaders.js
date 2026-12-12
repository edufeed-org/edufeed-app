/**
 * Profile feed loaders — start the network loaders that populate the
 * EventStore with a user's feed content (all feed kinds + reposts).
 *
 * Extracted from ProfileFeedView so the profile page can hoist loading to
 * page level (one loader set shared by all tabs) while the dashboard keeps
 * using ProfileFeedView standalone. Models subscribe separately; this module
 * only fetches.
 */
import { map, filter, Subscription } from 'rxjs';
import { OutboxModel } from 'applesauce-core/models';
import { groupPubkeysByRelay } from 'applesauce-core/helpers';
import { includeFallbackRelays } from 'applesauce-core/observable';
import { fetchEvents, fetchOutbox } from '$lib/loaders/base.js';
import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
import { runtimeConfig } from '$lib/stores/config.svelte.js';
import {
  getNoteRelays,
  getCalendarRelays,
  getEducationalRelays,
  getArticleRelays,
  getAllLookupRelays,
  getCommunikeyRelays
} from '$lib/helpers/relay-helper.js';
import { getWriteRelays } from '$lib/services/relay-service.svelte.js';
import { ALL_FEED_KINDS } from '$lib/helpers/profile-feed.js';
import { participationFilter } from '$lib/helpers/educational/participation.js';

/** Feed source config: kinds → relay function. Used directly on the classic
 *  path; on the outbox path the same sources supplement the user's write
 *  relays with the app's dedicated content relays. */
export const FEED_RELAY_SOURCES = [
  { kinds: [1], getRelays: getNoteRelays },
  { kinds: [31922, 31923], getRelays: getCalendarRelays },
  { kinds: [30142], getRelays: getEducationalRelays },
  { kinds: [30023, 30146], getRelays: getArticleRelays },
  { kinds: [39701, 9802, 1111], getRelays: getAllLookupRelays },
  { kinds: [1068], getRelays: getCommunikeyRelays }
];

/** Profile-page-only sources: publications and wikis have their own profile
 *  tab but no feed mixes them in (see TAB_KINDS in profile-tabs.js). Wikis
 *  use the all-lookup set, like the /wiki/<topic> route. */
const PROFILE_TAB_RELAY_SOURCES = [
  { kinds: [30040], getRelays: getEducationalRelays },
  { kinds: [30818], getRelays: getAllLookupRelays }
];

/**
 * "Beteiligt an": resources and articles by OTHER authors that name one of
 * the profiles as creator/contributor through a NIP-AMB p-tag live on the
 * educational / article relays, not on the profile's own write relays — one
 * `#p` loader per profile and kind, same on both paths.
 * @param {string[]} pubkeys
 * @returns {import('rxjs').Subscription[]}
 */
function startParticipationLoaders(pubkeys) {
  // shortcut: an article `#p` answer also holds body mentions and counts against
  // the limit; page it if a much-mentioned profile ever misses credited articles.
  /** @type {[string[], number][]} */
  const lanes = [
    [getEducationalRelays(), 30142],
    [getArticleRelays(), 30023]
  ];
  return lanes.flatMap(([relays, kind]) =>
    relays.length === 0
      ? []
      : pubkeys.map((pubkey) =>
          fetchEvents(relays, { ...participationFilter(pubkey, kind), limit: 50 }).subscribe()
        )
  );
}

/**
 * One request per author to their own write relays, once those are known —
 * one filter per kind group, each with its own limit: in a shared limit an
 * author's many notes pushed older publications and articles out.
 * The returned subscription also cancels requests still waiting on the
 * relay list.
 * @param {string[]} pubkeys
 * @param {number[][]} kindGroups
 * @returns {Subscription}
 */
function startWriteRelayLoaders(pubkeys, kindGroups) {
  const group = new Subscription();
  for (const pubkey of pubkeys) {
    getWriteRelays(pubkey)
      .then((relays) => {
        if (group.closed || relays.length === 0) return;
        const filters = kindGroups.map((kinds) => ({ kinds, authors: [pubkey], limit: 50 }));
        group.add(fetchEvents(relays, filters).subscribe());
      })
      .catch((err) => console.warn('profile write relays:', err));
  }
  return group;
}

/**
 * Start all feed loaders for the given authors. Relay getters are resolved
 * at call time — callers inside $effect should invoke this via untrack (or a
 * timeout) to avoid registering relay-config dependencies.
 *
 * `profilePage` (the profile page) also loads the profile-only tab kinds,
 * and asks each author's NIP-65 write relays for all of them: own content
 * often lives only there (an article on a personal relay, bookmarks, …), so
 * the app relays alone left a cold profile emptier than "Meine Inhalte".
 *
 * @param {{ pubkeys: string[], userPubkey?: string | null, profilePage?: boolean }} options
 * @returns {import('rxjs').Subscription[]} live subscriptions; caller unsubscribes on cleanup
 */
export function startProfileFeedLoaders({ pubkeys, userPubkey = null, profilePage = false }) {
  /** @type {import('rxjs').Subscription[]} */
  const subs = [];
  if (!pubkeys?.length) return subs;

  const sources = profilePage
    ? [...FEED_RELAY_SOURCES, ...PROFILE_TAB_RELAY_SOURCES]
    : FEED_RELAY_SOURCES;
  const outboxKinds = profilePage
    ? [...ALL_FEED_KINDS, ...PROFILE_TAB_RELAY_SOURCES.flatMap((s) => s.kinds)]
    : ALL_FEED_KINDS;

  subs.push(...startParticipationLoaders(pubkeys));
  if (profilePage) {
    subs.push(startWriteRelayLoaders(pubkeys, [...sources.map((s) => s.kinds), [6, 16]]));
    // Gated mode drops the fallback relays from getNoteRelays(). A profile's
    // own notes are often only there, or on a write relay that wants AUTH —
    // which an anonymous visitor or a slow signer cannot answer in time.
    const noteRelays = getNoteRelays();
    /** @type {string[]} */
    const fallbacks = (runtimeConfig.fallbackRelays || []).filter(
      (/** @type {string} */ relay) => !noteRelays.includes(relay)
    );
    if (fallbacks.length > 0) {
      subs.push(
        fetchEvents(fallbacks, [
          { kinds: [1], authors: pubkeys, limit: 50 },
          { kinds: [6, 16], authors: pubkeys, limit: 50 }
        ]).subscribe()
      );
    }
  }

  if (userPubkey) {
    // --- Outbox path: uses OutboxModel to send targeted filters per relay ---
    const outboxMap$ = eventStore
      .model(OutboxModel, userPubkey, {
        type: 'outbox',
        maxConnections: 20,
        maxRelaysPerUser: 3
      })
      .pipe(
        filter((pointers) => pointers != null && pointers.length > 0),
        includeFallbackRelays(runtimeConfig.fallbackRelays || []),
        map((pointers) => groupPubkeysByRelay(pointers))
      );

    subs.push(fetchOutbox(outboxMap$, { kinds: outboxKinds, limit: 50 }).subscribe());

    // Reposts via outbox (reposts live on user write relays)
    subs.push(fetchOutbox(outboxMap$, { kinds: [6, 16], limit: 50 }).subscribe());

    // Supplemental: app-specific relays for content that also lives on dedicated relays
    for (const source of sources) {
      const relays = source.getRelays();
      if (relays.length === 0) continue;

      subs.push(
        fetchEvents(relays, { kinds: source.kinds, authors: pubkeys, limit: 50 }).subscribe()
      );
    }
  } else {
    // --- Classic path: all pubkeys to all relays per content type ---
    for (const source of sources) {
      const relays = source.getRelays();
      if (relays.length === 0) continue;

      subs.push(
        fetchEvents(relays, { kinds: source.kinds, authors: pubkeys, limit: 50 }).subscribe()
      );
    }

    // Repost loader (classic path)
    const repostRelays = getNoteRelays();
    if (repostRelays.length > 0) {
      subs.push(
        fetchEvents(repostRelays, { kinds: [6, 16], authors: pubkeys, limit: 50 }).subscribe()
      );
    }
  }

  return subs;
}
