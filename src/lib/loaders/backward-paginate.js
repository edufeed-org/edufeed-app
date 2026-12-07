/**
 * Backward pagination over a single relay by `created_at`.
 *
 * Background: when a relay receives a bulk-dump from one author within a
 * narrow `created_at` window, a single REQ with `limit: N` returns N events
 * from that window — events from other authors with older `created_at` never
 * surface server-side. Paging backward with `until = oldestSeen - 1` walks
 * past the dump and lets older events through.
 *
 * Stops when:
 *   - the relay returns fewer than `pageSize` events on a page (exhausted), or
 *   - `maxRounds` rounds completed.
 *
 * Later visits resume: the newest `created_at` a full walk saw is remembered
 * per relay + filter (localStorage). Within a day, the next walk replays the
 * old events from the IDB cache and asks the relay only for newer ones: the
 * full walk was 1000 events (1.7 MB) on every load of /discover and /calendar.
 * A full walk runs again after a day (an event published late with an old
 * `created_at` is below the remembered mark) and whenever the cache is empty.
 * A walk that ended by a timeout or a relay failure leaves no mark.
 */
import { Observable } from 'rxjs';
import { timedPool } from './base.js';
import { cacheRequest } from '$lib/stores/event-cache.svelte.js';

const FULL_WALK_EVERY_MS = 24 * 3600 * 1000;
// Asked again below the mark: relay clocks differ and an event can arrive late.
const RESUME_MARGIN_S = 600;
// The IDB cache has written a page load's events a few seconds after the walk
// (measured: 2-3 s). The mark is made after that; a tab closed earlier leaves
// no mark and the next visit walks in full.
// shortcut: the mark does not know when the cache later drops calendar events
// (it prunes above 20,000 events); such events stay missing until the daily
// full walk. Compare against a count once the cache can be read reliably
// within a session (a nostr-idb read keeps returning its first, empty answer).
const MARK_DELAY_MS = 10_000;

/** @type {Map<string, Promise<any[]>>} one cache read for walks that start together, while it is pending (a page starts several per relay) */
const cacheReads = new Map();

/** @param {object} filter */
function readCache(filter) {
  const key = JSON.stringify(filter);
  let read = cacheReads.get(key);
  if (!read) {
    read = cacheRequest([/** @type {any} */ (filter)]).catch(() => []);
    cacheReads.set(key, read);
    read.finally(() => cacheReads.delete(key));
  }
  return read;
}

/** @param {string} relay @param {object} filter */
function markKey(relay, filter) {
  const text = relay + JSON.stringify(filter);
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return `paged:${hash}`;
}

/**
 * @param {string} key
 * @returns {{ newest: number, at: number } | null}
 */
function readMark(key) {
  try {
    const mark = JSON.parse(localStorage.getItem(key) ?? 'null');
    return typeof mark?.newest === 'number' && typeof mark?.at === 'number' ? mark : null;
  } catch {
    return null; // no storage (SSR, blocked): every walk is a full one
  }
}

/** @param {string} key @param {{ newest: number, at: number }} mark */
function writeMark(key, mark) {
  try {
    localStorage.setItem(key, JSON.stringify(mark));
  } catch {
    // not remembered: the next walk is a full one
  }
}

/**
 * @param {string} relay
 * @param {import('nostr-tools').Filter} baseFilter - filter WITHOUT `until` or `limit`
 * @param {{ maxRounds?: number, pageSize?: number }} [opts]
 * @returns {Observable<import('nostr-tools').NostrEvent>}
 */
export function backwardPaginateRelay(relay, baseFilter, opts = {}) {
  const { maxRounds = 10, pageSize = 100 } = opts;

  return new Observable((subscriber) => {
    let round = 0;
    /** @type {number | undefined} */
    let oldestCreatedAt;
    /** @type {import('rxjs').Subscription | undefined} */
    let currentSub;
    let torndown = false;

    const key = markKey(relay, baseFilter);
    const mark = readMark(key);
    /** @type {number | undefined} set when this walk resumes above a remembered mark */
    let since;
    let newest = mark?.newest ?? -Infinity;

    // A timeout or a dead relay ends a page like an exhausted relay does.
    // Such a walk must not be remembered as complete.
    let failed = false;

    function finish() {
      subscriber.complete();
      if (failed || newest === -Infinity) return;
      // A resumed walk keeps the time of the last FULL walk.
      const at = since !== undefined && mark ? mark.at : Date.now();
      setTimeout(() => writeMark(key, { newest, at }), MARK_DELAY_MS);
    }

    function startRound() {
      if (torndown) return;
      if (round >= maxRounds) return finish();
      round++;
      /** @type {any} */
      const filter = { ...baseFilter, limit: pageSize };
      if (since !== undefined) filter.since = since;
      if (oldestCreatedAt !== undefined) filter.until = oldestCreatedAt - 1;

      let received = 0;
      let roundOldest = Infinity;

      currentSub = timedPool([relay], filter, { onError: () => (failed = true) }).subscribe({
        next: (e) => {
          received++;
          if (e.created_at < roundOldest) roundOldest = e.created_at;
          // Never above now: an event stamped in the future would move the
          // mark past events that are published before that time.
          newest = Math.max(newest, Math.min(e.created_at, Math.floor(Date.now() / 1000)));
          subscriber.next(e);
        },
        error: (err) => subscriber.error(err),
        complete: () => {
          if (torndown) return;
          if (received < pageSize) return finish(); // relay exhausted
          oldestCreatedAt = roundOldest;
          startRound();
        }
      });
    }

    if (mark && Date.now() - mark.at < FULL_WALK_EVERY_MS) {
      readCache(baseFilter).then((cached) => {
        if (torndown) return;
        if (cached.length > 0) {
          for (const e of cached) subscriber.next(e);
          since = mark.newest - RESUME_MARGIN_S;
        }
        startRound();
      });
    } else {
      startRound();
    }
    return () => {
      torndown = true;
      currentSub?.unsubscribe();
    };
  });
}

/**
 * One request that later visits resume, for a relay that answers a filter in
 * full at once (a NIP-52 date window). Within a day of the last full answer
 * the events come from the IDB cache (`cacheFilter`, which the cache can
 * evaluate) and the relay is asked only for events published since then.
 * Same marks, margin and limits as backwardPaginateRelay.
 * shortcut: one localStorage mark per window ever opened (a month view adds
 * one per month); prune them if that list ever matters.
 *
 * @param {string} relay
 * @param {import('nostr-tools').Filter} filter
 * @param {import('nostr-tools').Filter} cacheFilter - a superset of `filter` the cache can read
 * @param {{ onError?: (error: unknown) => void }} [options] - told when the relay failed or timed out
 * @returns {Observable<import('nostr-tools').NostrEvent>}
 */
export function resumeRequest(relay, filter, cacheFilter, { onError } = {}) {
  return new Observable((subscriber) => {
    const key = markKey(relay, filter);
    const mark = readMark(key);
    /** @type {import('rxjs').Subscription | undefined} */
    let sub;
    let torndown = false;

    /** @param {number} [since] */
    function ask(since) {
      if (torndown) return;
      const askedAt = Math.floor(Date.now() / 1000);
      let failed = false;
      sub = timedPool([relay], [since === undefined ? filter : { ...filter, since }], {
        onError: (error) => {
          failed = true;
          onError?.(error);
        }
      }).subscribe({
        next: (e) => subscriber.next(e),
        error: (err) => subscriber.error(err),
        complete: () => {
          subscriber.complete();
          if (failed) return;
          // A resumed answer keeps the time of the last FULL answer.
          const at = since !== undefined && mark ? mark.at : Date.now();
          setTimeout(() => writeMark(key, { newest: askedAt, at }), MARK_DELAY_MS);
        }
      });
    }

    if (mark && Date.now() - mark.at < FULL_WALK_EVERY_MS) {
      readCache(cacheFilter).then((cached) => {
        if (torndown) return;
        for (const e of cached) subscriber.next(e);
        ask(cached.length > 0 ? mark.newest - RESUME_MARGIN_S : undefined);
      });
    } else {
      ask();
    }
    return () => {
      torndown = true;
      sub?.unsubscribe();
    };
  });
}
