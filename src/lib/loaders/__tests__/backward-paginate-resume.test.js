/**
 * backwardPaginateRelay remembers how far it paged: a later visit takes the
 * old events from the IDB cache and asks the relay only for newer ones,
 * instead of paging the same 1000 events (1.7 MB) on every page load.
 *
 * @vitest-environment node
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Subject } from 'rxjs';

/** @type {Array<{ filter: any, subject: Subject<any>, onError?: (e: unknown) => void }>} */
let calls;
/** @type {any[]} */
let cached;
let cacheReads = 0;
vi.mock('../base.js', () => ({
  timedPool: vi.fn((_relays, filter, options) => {
    const subject = new Subject();
    calls.push({ filter, subject, onError: options?.onError });
    return subject.asObservable();
  })
}));
vi.mock('$lib/stores/event-cache.svelte.js', () => ({
  cacheRequest: async () => {
    cacheReads++;
    return cached;
  }
}));

/** @type {Map<string, string>} */
const storage = new Map();
vi.stubGlobal('localStorage', {
  getItem: (/** @type {string} */ k) => storage.get(k) ?? null,
  setItem: (/** @type {string} */ k, /** @type {string} */ v) => void storage.set(k, v)
});

const { backwardPaginateRelay } = await import('../backward-paginate.js');

const RELAY = 'wss://relay.example/';
const FILTER = { kinds: [31922, 31923] };
const NOW_S = 2_000_000_000;
const event = (/** @type {number} */ createdAt) => ({
  id: `id-${createdAt}`,
  created_at: createdAt,
  kind: 31923
});
/** Lets promises settle and moves the clock (the mark is written after the cache flush). */
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

/**
 * One full walk that sees `events`; the cache holds them afterwards.
 * @param {any[]} events
 * @param {{ fail?: boolean }} [how]
 */
async function firstVisit(events, { fail = false } = {}) {
  backwardPaginateRelay(RELAY, FILTER).subscribe();
  for (const e of events) calls[0].subject.next(e);
  if (fail) calls[0].onError?.(new Error('timeout'));
  calls[0].subject.complete();
  cached = events;
  await pass(20_000);
  calls = [];
  cacheReads = 0;
}

/**
 * @param {string} [relay]
 * @param {any} [filter]
 * @returns {Promise<any>} the filter of the first request of the next walk
 */
async function nextWalkFilter(relay = RELAY, filter = FILTER) {
  backwardPaginateRelay(relay, filter).subscribe();
  await pass();
  return calls[0].filter;
}

describe('backwardPaginateRelay, later visits', () => {
  beforeEach(() => {
    calls = [];
    cached = [];
    cacheReads = 0;
    storage.clear();
    vi.useFakeTimers({ now: NOW_S * 1000 });
  });
  afterEach(() => vi.useRealTimers());

  it('asks only for events newer than the last visit and replays the rest from the cache', async () => {
    const old = [event(1000), event(900), event(800)];
    await firstVisit(old);

    /** @type {any[]} */
    const seen = [];
    backwardPaginateRelay(RELAY, FILTER).subscribe((e) => seen.push(e));
    await pass();
    expect(calls).toHaveLength(1);
    // A margin below the newest event seen: relay clocks and late arrivals.
    expect(calls[0].filter).toMatchObject({ kinds: [31922, 31923], since: 1000 - 600 });
    calls[0].subject.next(event(1100));
    calls[0].subject.complete();

    expect(seen.map((e) => e.created_at)).toEqual([1000, 900, 800, 1100]);
  });

  it('walks in full again when the cache is empty (cleared browser data)', async () => {
    await firstVisit([event(1000), event(900), event(800)]);
    cached = [];
    expect((await nextWalkFilter()).since).toBeUndefined();
  });

  it('leaves no mark when the walk ended by a timeout or a relay failure', async () => {
    await firstVisit([event(1000), event(900)], { fail: true });
    expect((await nextWalkFilter()).since).toBeUndefined();
  });

  it('leaves no mark when the tab closes before the cache has written the events', async () => {
    backwardPaginateRelay(RELAY, FILTER).subscribe();
    calls[0].subject.next(event(1000));
    calls[0].subject.complete();
    cached = [event(1000)];
    await pass(5_000); // closed here: the mark is made 10 s after the walk
    expect(storage.size).toBe(0);
  });

  it('never remembers a time in the future', async () => {
    await firstVisit([event(NOW_S + 86_400), event(1000)]);
    expect((await nextWalkFilter()).since).toBeLessThanOrEqual(NOW_S);
  });

  it('walks in full again after a day, so events published late with an old date are found', async () => {
    await firstVisit([event(1000)]);
    await pass(25 * 3600 * 1000);
    expect((await nextWalkFilter()).since).toBeUndefined();
  });

  it('keeps separate memory per relay and filter', async () => {
    await firstVisit([event(1000)]);
    expect((await nextWalkFilter('wss://other.example/')).since).toBeUndefined();
    calls = [];
    expect((await nextWalkFilter(RELAY, { ...FILTER, authors: ['a'] })).since).toBeUndefined();
  });

  it('reads the cache once for walks that start together', async () => {
    await firstVisit([event(1000)]);
    await pass(20_000);
    cacheReads = 0;
    for (let i = 0; i < 3; i++) backwardPaginateRelay(RELAY, FILTER).subscribe();
    await pass();
    expect(calls).toHaveLength(3);
    expect(cacheReads).toBe(1);
  });
});
