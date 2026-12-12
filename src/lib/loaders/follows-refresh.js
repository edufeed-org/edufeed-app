/**
 * Relay lists (kind 10002) and profiles (kind 0) of the people the user
 * follows. The outbox model and the contact search need them in the
 * EventStore; asking the lookup relays for all of them on every page load
 * was 2-3 MB for 587 follows (2026-12-12), almost all of it unchanged.
 *
 * Both kinds are persisted (event-cache), so: read them from the cache, then
 * ask the relays in full only for what is not there, and for the rest only
 * for versions published since the last look. Which follows a look covered
 * is remembered per user and device.
 */
import { defer, from, merge, EMPTY } from 'rxjs';
import { mergeMap, tap } from 'rxjs/operators';
import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
import { cacheRequest } from '$lib/stores/event-cache.svelte.js';
import { fetchEvents } from '$lib/loaders/base.js';

/** Authors per REQ; relays cap filter sizes. */
const AUTHOR_CHUNK = 200;
/** Clock skew between the device and the authors' clients. */
const SINCE_MARGIN_SECONDS = 3600;
export const FOLLOWS_REFRESHED_PREFIX = 'edufeed:follows-refreshed:';

/** Start of this session's first look per user: every save of the session uses it. */
const sessionStart = new Map();

/** @param {string} user @returns {{ at: number, covered: string[] }} */
function loadState(user) {
  try {
    const state = JSON.parse(localStorage.getItem(FOLLOWS_REFRESHED_PREFIX + user) ?? 'null');
    if (typeof state?.at === 'number' && Array.isArray(state.covered)) return state;
  } catch {
    // No storage or garbage: a full look.
  }
  return { at: 0, covered: [] };
}

/**
 * @param {string} user - the active user's pubkey
 * @param {string[]} pubkeys - the follows to load
 * @param {{ relayListRelays: string[], profileRelays: string[], now?: () => number }} opts
 * @returns {import('rxjs').Observable<any>}
 */
export function refreshFollows(user, pubkeys, { relayListRelays, profileRelays, now }) {
  if (pubkeys.length === 0) return EMPTY;
  const startedAt = (now ?? (() => Math.floor(Date.now() / 1000)))();
  const firstOfSession = !sessionStart.has(user);
  if (firstOfSession) sessionStart.set(user, startedAt);
  const state = loadState(user);
  const covered = new Set(state.covered);

  const save = () => {
    // A one-shot completes the same way when every relay failed.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    // The first look of a session replaces the list (unfollowed people drop
    // out), later ones (new follows) add to it.
    const next = firstOfSession ? pubkeys : [...new Set([...loadState(user).covered, ...pubkeys])];
    try {
      localStorage.setItem(
        FOLLOWS_REFRESHED_PREFIX + user,
        JSON.stringify({ at: sessionStart.get(user), covered: next })
      );
    } catch {
      // Storage full or blocked: the next session looks in full.
    }
  };

  return defer(() => from(cacheRequest([{ kinds: [0, 10002], authors: pubkeys }]))).pipe(
    mergeMap((cached) => {
      for (const event of cached) eventStore.add(event);
      /** @type {import('rxjs').Observable<any>[]} */
      const requests = [];
      /** @param {number} kind @param {string[]} relays */
      const ask = (kind, relays) => {
        if (relays.length === 0) return;
        // "Changed since" is only an answer for someone the last look
        // covered and whose event is here; everyone else is asked in full.
        const known = pubkeys.filter(
          (pk) => state.at > 0 && covered.has(pk) && eventStore.getReplaceable(kind, pk)
        );
        const knownSet = new Set(known);
        const unknown = pubkeys.filter((pk) => !knownSet.has(pk));
        const since = state.at - SINCE_MARGIN_SECONDS;
        for (let i = 0; i < known.length; i += AUTHOR_CHUNK) {
          const authors = known.slice(i, i + AUTHOR_CHUNK);
          requests.push(fetchEvents(relays, { kinds: [kind], authors, since }));
        }
        for (let i = 0; i < unknown.length; i += AUTHOR_CHUNK) {
          const authors = unknown.slice(i, i + AUTHOR_CHUNK);
          requests.push(fetchEvents(relays, { kinds: [kind], authors }));
        }
      };
      ask(10002, relayListRelays);
      ask(0, profileRelays);
      return merge(...requests);
    }),
    tap({ complete: save })
  );
}

/** Test helper — forget the session's first look. */
export function _resetFollowsRefresh() {
  sessionStart.clear();
}
