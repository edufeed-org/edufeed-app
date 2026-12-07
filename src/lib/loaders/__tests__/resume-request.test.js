/**
 * resumeRequest remembers when a relay last answered a filter in full: a later
 * visit takes the old events from the IDB cache and asks only for newer ones
 * (the calendar's date window was 396 events / 763 kB on every visit).
 *
 * @vitest-environment node
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Subject } from 'rxjs';

/** @type {Array<{ filter: any, subject: Subject<any>, onError?: (e: unknown) => void }>} */
let calls;
/** @type {any[]} */
let cached;
vi.mock('../base.js', () => ({
  timedPool: vi.fn((_relays, [filter], options) => {
    const subject = new Subject();
    calls.push({ filter, subject, onError: options?.onError });
    return subject.asObservable();
  })
}));
vi.mock('$lib/stores/event-cache.svelte.js', () => ({
  cacheRequest: async () => cached
}));

/** @type {Map<string, string>} */
const storage = new Map();
vi.stubGlobal('localStorage', {
  getItem: (/** @type {string} */ k) => storage.get(k) ?? null,
  setItem: (/** @type {string} */ k, /** @type {string} */ v) => void storage.set(k, v)
});

const { resumeRequest } = await import('../backward-paginate.js');

const RELAY = 'wss://dates.example/';
const CACHE_FILTER = { kinds: [31922, 31923] };
const WINDOW = { ...CACHE_FILTER, '#start_before': ['200'], '#end_after': ['100'] };
const NOW_S = 2_000_000_000;
const event = (/** @type {number} */ createdAt) => ({
  id: `id-${createdAt}`,
  created_at: createdAt
});
const pass = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

/** @param {{ fail?: boolean, filter?: any }} [how] */
async function firstVisit({ fail = false, filter = WINDOW } = {}) {
  resumeRequest(RELAY, filter, CACHE_FILTER).subscribe();
  calls[0].subject.next(event(NOW_S - 50));
  if (fail) calls[0].onError?.(new Error('timeout'));
  calls[0].subject.complete();
  cached = [event(NOW_S - 50)];
  await pass(20_000);
  calls = [];
}

/** @param {any} [filter] */
async function nextVisit(filter = WINDOW) {
  /** @type {any[]} */
  const seen = [];
  resumeRequest(RELAY, filter, CACHE_FILTER).subscribe((e) => seen.push(e));
  await pass();
  return { filter: calls[0].filter, seen };
}

describe('resumeRequest', () => {
  beforeEach(() => {
    calls = [];
    cached = [];
    storage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(NOW_S * 1000);
  });
  afterEach(() => vi.useRealTimers());

  it('asks for the whole filter on a first visit', async () => {
    resumeRequest(RELAY, WINDOW, CACHE_FILTER).subscribe();
    await pass();
    expect(calls[0].filter).toEqual(WINDOW);
  });

  it('replays the cache and asks only for newer events within a day', async () => {
    await firstVisit();
    vi.setSystemTime((NOW_S + 3600) * 1000);
    const { filter, seen } = await nextVisit();
    // since = when the first visit asked, minus the clock margin
    expect(filter).toEqual({ ...WINDOW, since: NOW_S - 600 });
    expect(seen).toEqual([event(NOW_S - 50)]);
  });

  it('keeps the time of the last full answer on a resumed visit', async () => {
    await firstVisit();
    vi.setSystemTime((NOW_S + 3600) * 1000);
    await nextVisit();
    calls[0].subject.complete();
    await pass(20_000);
    calls = [];
    vi.setSystemTime((NOW_S + 25 * 3600) * 1000);
    expect((await nextVisit()).filter).toEqual(WINDOW);
  });

  it('asks in full again after a day', async () => {
    await firstVisit();
    vi.setSystemTime((NOW_S + 25 * 3600) * 1000);
    expect((await nextVisit()).filter).toEqual(WINDOW);
  });

  it('asks in full when the request before failed', async () => {
    await firstVisit({ fail: true });
    expect((await nextVisit()).filter).toEqual(WINDOW);
  });

  it('asks in full when the cache is empty', async () => {
    await firstVisit();
    cached = [];
    expect((await nextVisit()).filter).toEqual(WINDOW);
  });

  it('remembers each filter on its own', async () => {
    await firstVisit();
    const other = { ...WINDOW, '#start_before': ['300'] };
    expect((await nextVisit(other)).filter).toEqual(other);
  });
});
