/**
 * "Gefolgt von Anna, Jörg +3" — which of the viewer's follows have a person
 * in their contact list (kind 3). The strongest hint for telling two people
 * of the same name apart: the one your own people follow is probably the one
 * you mean (issue 0e3ad5c7, "Wie finde ich die richtige Gina?").
 *
 * The answer is computed from the kind 3s in the EventStore. To have them,
 * `requestFollowedBy` asks the lookup relays — once per subject — for the
 * follows' contact lists that tag the subjects (`#p`), so a relay only sends
 * the lists that matter. Those lists are still ~140 KB each (57 MB on a home
 * page load, 2026-12-11), so: one relay at a time and after the page's own
 * content (`fetchEventsFromFirst`), and the answer — a few pubkeys per
 * subject — is kept per device for a day and served stale while it is asked
 * again.
 */
import { EMPTY, Subject, concatMap, from, merge, take } from 'rxjs';
import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
import { fetchEvents, fetchEventsFromFirst } from '$lib/loaders/base.js';
import { getProfileLookupRelays } from '$lib/helpers/relay-helper.js';

/**
 * Relays that answer a REQ with `limit: 3` with every match: purplepag.es
 * sent all 200 contact lists of a chunk (12-19 MB) where strfry sends three
 * (measured 2026-12-12).
 * shortcut: a fixed list, drop the entry when the relay honours `limit`.
 */
const IGNORES_LIMIT = new Set(['wss://purplepag.es']);

/** Authors per REQ; a long follow list is split, relays cap filter sizes. */
const AUTHOR_CHUNK = 200;

/** p-tags per contact-list event, computed once per event object. */
const followSets = new WeakMap();

/**
 * @param {any} event - a kind 3
 * @returns {Set<string>}
 */
function followSetOf(event) {
  let set = followSets.get(event);
  if (!set) {
    /** @type {string[][]} */
    const tags = event.tags;
    set = new Set(tags.filter((t) => t[0] === 'p' && t[1]).map((t) => t[1]));
    followSets.set(event, set);
  }
  return set;
}

/** How long a cached answer is used without asking the relays again. */
export const FOLLOWED_BY_TTL_MS = 24 * 3600 * 1000;
const CACHE_KEY = 'edufeed:followed-by';
/** Subjects kept per device; the oldest answers go first. */
const CACHE_MAX_SUBJECTS = 300;

/** @typedef {{ sig: string, by: Record<string, { at: number, f: string[], capped?: boolean }> }} FollowedByCache */

/** Identifies a follow list: answers of another list (another account) do not apply. */
const signatureOf = (/** @type {string[]} */ follows) =>
  `${follows.length}:${follows[0]}:${follows[follows.length - 1]}`;

/** @type {FollowedByCache | null} in-memory copy of the stored cache */
let cache = null;

/** @param {string} sig @returns {FollowedByCache} */
function cacheFor(sig) {
  if (cache?.sig === sig) return cache;
  try {
    const stored = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null');
    if (stored?.sig === sig && stored.by && typeof stored.by === 'object') return (cache = stored);
  } catch {
    // No storage (SSR, blocked) or garbage: start empty.
  }
  return (cache = { sig, by: {} });
}

/**
 * Keep what the store says now about the answered subjects.
 * @param {string[]} subjects
 * @param {string[]} follows
 * @param {number} [cap] - the request stopped at this many followers
 */
function remember(subjects, follows, cap) {
  // shortcut: a one-shot completes the same way when every relay failed, so
  // an offline look would be remembered as "nobody" for a day; skip it then.
  // Give fetchEventsFromFirst a failure signal if this guard proves too thin.
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  const current = cacheFor(signatureOf(follows));
  const at = Date.now();
  for (const subject of subjects) {
    const f = followersAmong(subject, follows);
    // An answer cut off at `cap` is not the whole list of followers.
    current.by[subject] = cap && f.length >= cap ? { at, f, capped: true } : { at, f };
  }
  const entries = Object.entries(current.by);
  if (entries.length > CACHE_MAX_SUBJECTS) {
    entries.sort((a, b) => b[1].at - a[1].at);
    current.by = Object.fromEntries(entries.slice(0, CACHE_MAX_SUBJECTS));
  }
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(current));
  } catch {
    // Storage full or blocked: the answer lives for this session only.
  }
}

/**
 * The follows (in the given order) whose contact list has `subject` — from
 * the lists in the store, plus the answer remembered on this device.
 * @param {string} subject
 * @param {string[]} follows - the viewer's follows
 * @returns {string[]}
 */
export function followersAmong(subject, follows) {
  const remembered = new Set(cacheFor(signatureOf(follows)).by[subject]?.f);
  /** @type {string[]} */
  const out = [];
  for (const follow of follows) {
    if (follow === subject) continue;
    const list = eventStore.getReplaceable(3, follow);
    if (list ? followSetOf(list).has(subject) : remembered.has(follow)) out.push(follow);
  }
  return out;
}

/** Subjects asked about for the current follow list (ask-once, like trust scores). */
let asked = new Set();
/** Subjects asked about with `atLeast` only. */
let askedCapped = new Set();
/** The follow list `asked` belongs to; a different list starts over. */
let askedFor = '';

/** Emits whenever a contact list arrived — consumers recompute. */
export const followedByUpdates = new Subject();

/**
 * Fetch the follows' contact lists that tag subjects not asked about yet —
 * neither in this session nor, within the last day, on this device.
 * Fire-and-forget; events land in the EventStore.
 *
 * `atLeast: n` is for a caller that only needs to know whether n follows
 * follow a subject (the blur decision): each subject is asked for with
 * `limit: n`, so a relay sends at most n signed lists instead of all of them.
 * @param {Iterable<string>} subjects
 * @param {string[]} follows
 * @param {{ atLeast?: number }} [opts]
 */
export function requestFollowedBy(subjects, follows, { atLeast } = {}) {
  if (follows.length === 0) return;
  const signature = signatureOf(follows);
  if (signature !== askedFor) {
    askedFor = signature;
    asked = new Set();
    askedCapped = new Set();
  }
  const known = cacheFor(signature).by;
  const now = Date.now();
  const fresh = [...subjects].filter(
    (pk) =>
      !asked.has(pk) &&
      !(atLeast && askedCapped.has(pk)) &&
      !(known[pk] && now - known[pk].at < FOLLOWED_BY_TTL_MS && (atLeast || !known[pk].capped))
  );
  if (fresh.length === 0) return;
  for (const pk of fresh) (atLeast ? askedCapped : asked).add(pk);
  if (atLeast) {
    for (const subject of fresh) requestAtLeast(subject, follows, atLeast);
    return;
  }
  enqueue((done) => {
    const relays = getProfileLookupRelays();
    // A follow whose list is in the store has answered for every subject: an
    // earlier batch that tagged other subjects brought the whole list.
    const unknown = follows.filter((pk) => !eventStore.getReplaceable(3, pk));
    const chunks = [];
    for (let i = 0; i < unknown.length; i += AUTHOR_CHUNK) {
      chunks.push(
        fetchEventsFromFirst(relays, {
          kinds: [3],
          authors: unknown.slice(i, i + AUTHOR_CHUNK),
          '#p': fresh
        })
      );
    }
    merge(...chunks).subscribe({
      next: () => followedByUpdates.next(undefined),
      complete: () => {
        remember(fresh, follows);
        done();
      },
      error: done
    });
  });
}

/**
 * One subject, at most `atLeast` lists per request. Not queued behind the
 * full requests: these are small and a person stays blurred until answered.
 * Asked relay by relay and chunk by chunk, and no further once enough follow.
 * Relays that ignore `limit` are left out: the lists arrive in one burst
 * that `take` cannot stop.
 * @param {string} subject
 * @param {string[]} follows
 * @param {number} atLeast
 */
function requestAtLeast(subject, follows, atLeast) {
  const relays = getProfileLookupRelays().filter((relay) => !IGNORES_LIMIT.has(relay));
  const unknown = follows.filter((pk) => !eventStore.getReplaceable(3, pk));
  /** @type {Array<[string[], string]>} */
  const steps = [];
  for (let i = 0; i < unknown.length; i += AUTHOR_CHUNK) {
    for (const relay of relays) steps.push([unknown.slice(i, i + AUTHOR_CHUNK), relay]);
  }
  from(steps)
    .pipe(
      concatMap(([authors, relay]) =>
        followersAmong(subject, follows).length >= atLeast
          ? EMPTY
          : fetchEvents(
              [relay],
              { kinds: [3], authors, '#p': [subject], limit: atLeast },
              { background: true }
            ).pipe(take(atLeast))
      )
    )
    .subscribe({
      next: () => followedByUpdates.next(undefined),
      complete: () => remember([subject], follows, atLeast),
      error: () => {}
    });
}

/**
 * Requests run one after another: two batches of subjects asked at the same
 * moment each got the same lists back (15 MB twice); the second one now
 * starts when the first has filled the store and asks only for the rest.
 * @type {Array<(done: () => void) => void>}
 */
let waiting = [];
let running = false;

/** @param {(done: () => void) => void} job */
function enqueue(job) {
  waiting.push(job);
  if (!running) runNext();
}

function runNext() {
  const job = waiting.shift();
  running = !!job;
  job?.(runNext);
}

/** Test helper — forget what was asked (the stored cache stays). */
export function _resetFollowedBy() {
  asked = new Set();
  askedCapped = new Set();
  askedFor = '';
  cache = null;
  waiting = [];
  running = false;
}
