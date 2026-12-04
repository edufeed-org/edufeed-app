/**
 * backwardPaginateRelay remembers how far it paged: a later visit takes the
 * old events from the IDB cache and asks the relay only for newer ones,
 * instead of paging the same 1000 events (1.7 MB) on every page load.
 *
 * @vitest-environment node
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Subject, firstValueFrom } from 'rxjs';
import { toArray } from 'rxjs/operators';

/** @type {Array<{ filter: any, subject: Subject<any> }>} */
let calls;
/** @type {any[]} */
let cached;
vi.mock('../base.js', () => ({
  timedPool: vi.fn((_relays, filter) => {
    const subject = new Subject();
    calls.push({ filter, subject });
    return subject.asObservable();
  })
}));
vi.mock('$lib/stores/event-cache.svelte.js', () => ({ cacheRequest: async () => cached }));

/** @type {Map<string, string>} */
const storage = new Map();
vi.stubGlobal('localStorage', {
  getItem: (/** @type {string} */ k) => storage.get(k) ?? null,
  setItem: (/** @type {string} */ k, /** @type {string} */ v) => void storage.set(k, v)
});

const { backwardPaginateRelay } = await import('../backward-paginate.js');

const RELAY = 'wss://relay.example/';
const FILTER = { kinds: [31922, 31923] };
const event = (/** @type {number} */ createdAt) => ({
  id: `id-${createdAt}`,
  created_at: createdAt,
  kind: 31923
});
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** One full run that sees three events, newest created_at 1000. */
async function firstVisit() {
  const done = firstValueFrom(backwardPaginateRelay(RELAY, FILTER).pipe(toArray()));
  for (const e of [event(1000), event(900), event(800)]) calls[0].subject.next(e);
  calls[0].subject.complete();
  await done;
  calls = [];
}

describe('backwardPaginateRelay, later visits', () => {
  beforeEach(() => {
    calls = [];
    cached = [];
    storage.clear();
    vi.useRealTimers();
  });

  it('asks only for events newer than the last visit and replays the rest from the cache', async () => {
    await firstVisit();
    cached = [event(1000), event(900), event(800)];

    const done = firstValueFrom(backwardPaginateRelay(RELAY, FILTER).pipe(toArray()));
    await tick();
    expect(calls).toHaveLength(1);
    // A margin below the newest event seen: relay clocks and late arrivals.
    expect(calls[0].filter).toMatchObject({ kinds: [31922, 31923], since: 1000 - 600 });
    calls[0].subject.next(event(1100));
    calls[0].subject.complete();

    expect((await done).map((e) => e.created_at)).toEqual([1000, 900, 800, 1100]);
  });

  it('pages in full again when the cache is empty (cleared browser data)', async () => {
    await firstVisit();
    cached = [];

    backwardPaginateRelay(RELAY, FILTER).subscribe();
    await tick();
    expect(calls[0].filter.since).toBeUndefined();
  });

  it('pages in full again after a day, so events published late with an old date are found', async () => {
    await firstVisit();
    cached = [event(1000)];
    vi.useFakeTimers({ now: Date.now() + 25 * 3600 * 1000, toFake: ['Date'] });

    backwardPaginateRelay(RELAY, FILTER).subscribe();
    await tick();
    expect(calls[0].filter.since).toBeUndefined();
  });

  it('keeps separate memory per relay and filter', async () => {
    await firstVisit();
    cached = [event(1000)];

    backwardPaginateRelay('wss://other.example/', FILTER).subscribe();
    backwardPaginateRelay(RELAY, { ...FILTER, authors: ['a'] }).subscribe();
    await tick();
    expect(calls.map((c) => c.filter.since)).toEqual([undefined, undefined]);
  });
});
