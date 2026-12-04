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
 */
import { Observable } from 'rxjs';
import { timedPool } from './base.js';
import { cacheRequest } from '$lib/stores/event-cache.svelte.js';

const FULL_WALK_EVERY_MS = 24 * 3600 * 1000;
// Asked again below the mark: relay clocks differ and an event can arrive late.
const RESUME_MARGIN_S = 600;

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

    function finish() {
      if (newest > -Infinity) {
        // A resumed walk keeps the time of the last FULL walk.
        writeMark(key, { newest, at: since !== undefined && mark ? mark.at : Date.now() });
      }
      subscriber.complete();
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

      currentSub = timedPool([relay], filter).subscribe({
        next: (e) => {
          received++;
          if (e.created_at < roundOldest) roundOldest = e.created_at;
          if (e.created_at > newest) newest = e.created_at;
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
      cacheRequest([baseFilter])
        .catch(() => [])
        .then((cached) => {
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
