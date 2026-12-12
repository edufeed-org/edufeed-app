// @ts-nocheck
/** @vitest-environment jsdom */
/**
 * refreshFollows — relay lists and profiles of the follows: from the cache
 * first, then the relays in full only for what is not here, otherwise only
 * for versions published since the last look.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const ME = 'f'.repeat(64);
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

const io = vi.hoisted(() => ({ cached: [], held: new Map(), requests: [], answers: [] }));
vi.mock('$lib/stores/event-cache.svelte.js', () => ({ cacheRequest: async () => io.cached }));
vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  eventStore: {
    add: (event) => io.held.set(`${event.kind}:${event.pubkey}`, event),
    getReplaceable: (kind, pubkey) => io.held.get(`${kind}:${pubkey}`)
  }
}));
vi.mock('$lib/loaders/base.js', async () => {
  const { Subject } = await import('rxjs');
  return {
    fetchEvents: (relays, filter) => {
      io.requests.push([relays, filter]);
      const answer = new Subject();
      io.answers.push(answer);
      return answer;
    }
  };
});

const { refreshFollows, _resetFollowsRefresh, FOLLOWS_REFRESHED_PREFIX } = await import(
  '$lib/loaders/follows-refresh.js'
);

const RELAYS = { relayListRelays: ['wss://lists'], profileRelays: ['wss://profiles'] };
const event = (kind, pubkey) => ({ kind, pubkey, created_at: 1, tags: [], content: '' });
/** Run one look to its end. */
async function look(pubkeys, now) {
  const done = vi.fn();
  refreshFollows(ME, pubkeys, { ...RELAYS, now: () => now }).subscribe({ complete: done });
  await vi.waitFor(() => expect(io.requests.length).toBeGreaterThan(0));
  for (const answer of io.answers) answer.complete();
  expect(done).toHaveBeenCalled();
}

beforeEach(() => {
  localStorage.clear();
  _resetFollowsRefresh();
  io.cached = [];
  io.held = new Map();
  io.requests = [];
  io.answers = [];
  vi.unstubAllGlobals();
});

describe('refreshFollows', () => {
  it('the first look on a device asks for everyone in full', async () => {
    await look([A, B], 5_000_000);
    expect(io.requests).toEqual([
      [['wss://lists'], { kinds: [10002], authors: [A, B] }],
      [['wss://profiles'], { kinds: [0], authors: [A, B] }]
    ]);
  });

  // 587 relay lists and profiles on every page load were 2-3 MB.
  it('a later session asks only for what changed since, for follows it holds', async () => {
    await look([A, B], 5_000_000);
    _resetFollowsRefresh(); // next session
    io.requests = [];
    io.answers = [];
    io.cached = [event(10002, A), event(0, A), event(0, B)];
    await look([A, B], 6_000_000);
    expect(io.requests).toEqual([
      [['wss://lists'], { kinds: [10002], authors: [A], since: 5_000_000 - 3600 }],
      [['wss://lists'], { kinds: [10002], authors: [B] }], // B has no relay list here
      [['wss://profiles'], { kinds: [0], authors: [A, B], since: 5_000_000 - 3600 }]
    ]);
  });

  it('puts the cached events into the store before asking', async () => {
    io.cached = [event(10002, A)];
    await look([A], 5_000_000);
    expect(io.held.has(`10002:${A}`)).toBe(true);
  });

  it('a follow the last look did not cover is asked in full, even when cached', async () => {
    await look([A], 5_000_000);
    _resetFollowsRefresh();
    io.requests = [];
    io.answers = [];
    io.cached = [event(0, A), event(0, B), event(10002, A), event(10002, B)];
    await look([A, B], 6_000_000);
    expect(io.requests).toContainEqual([['wss://profiles'], { kinds: [0], authors: [B] }]);
    expect(io.requests).toContainEqual([['wss://lists'], { kinds: [10002], authors: [B] }]);
  });

  it('remembers the look per user', async () => {
    await look([A, B], 5_000_000);
    expect(JSON.parse(localStorage.getItem(FOLLOWS_REFRESHED_PREFIX + ME))).toEqual({
      at: 5_000_000,
      covered: [A, B]
    });
  });

  it('a second look of the session (a new follow) keeps the first look’s time', async () => {
    await look([A], 5_000_000);
    io.requests = [];
    io.answers = [];
    await look([B], 5_000_500);
    expect(JSON.parse(localStorage.getItem(FOLLOWS_REFRESHED_PREFIX + ME))).toEqual({
      at: 5_000_000,
      covered: [A, B]
    });
  });

  // A one-shot completes the same way when every relay failed.
  it('a look made offline is not remembered', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await look([A], 5_000_000);
    expect(localStorage.getItem(FOLLOWS_REFRESHED_PREFIX + ME)).toBeNull();
  });

  it('a look that was cut off is not remembered', async () => {
    const sub = refreshFollows(ME, [A], { ...RELAYS, now: () => 5_000_000 }).subscribe();
    await vi.waitFor(() => expect(io.requests.length).toBeGreaterThan(0));
    sub.unsubscribe();
    expect(localStorage.getItem(FOLLOWS_REFRESHED_PREFIX + ME)).toBeNull();
  });

  it('asks nothing without follows and skips a kind without relays', async () => {
    refreshFollows(ME, [], RELAYS).subscribe();
    expect(io.requests).toEqual([]);
    refreshFollows(ME, [A], { relayListRelays: [], profileRelays: ['wss://profiles'] }).subscribe();
    await vi.waitFor(() => expect(io.requests.length).toBe(1));
    expect(io.requests[0][1].kinds).toEqual([0]);
  });

  it('splits a long follow list', async () => {
    const many = Array.from({ length: 450 }, (_, i) => i.toString(16).padStart(64, '0'));
    refreshFollows(ME, many, {
      relayListRelays: [],
      profileRelays: ['wss://profiles']
    }).subscribe();
    await vi.waitFor(() => expect(io.requests.length).toBe(3));
    expect(io.requests.map((r) => r[1].authors.length)).toEqual([200, 200, 50]);
  });
});
