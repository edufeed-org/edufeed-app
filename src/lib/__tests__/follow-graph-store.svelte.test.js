// @ts-nocheck
/* eslint-disable no-undef -- $effect / $state are Svelte runes, available in .svelte.js context */
/** @vitest-environment jsdom */
/**
 * useFollowGraph(getPubkey) — followers (contact lists that p-tag the
 * person) and following (their own contact list) for a profile. The number
 * of followers comes from a NIP-45 COUNT; the follower lists themselves
 * (~50 KB each, 59 MB for one profile view) load only when the list is
 * opened, or when no relay can count.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { Subject } from 'rxjs';

const P = 'f'.repeat(64);
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

const store = vi.hoisted(() => ({ timeline: null, replaceable: null, filters: [] }));
vi.mock('$lib/stores/nostr-infrastructure.svelte', async () => {
  const { Subject } = await import('rxjs');
  return {
    eventStore: {
      model: (_model, filter) => {
        store.filters.push(filter);
        store.timeline = new Subject();
        return store.timeline;
      },
      replaceable: () => {
        store.replaceable = new Subject();
        return store.replaceable;
      }
    }
  };
});
vi.mock('applesauce-core/models', () => ({ TimelineModel: 'TimelineModel' }));
const loaders = vi.hoisted(() => ({
  fetchEvents: vi.fn(),
  fetchEventsFromFirst: vi.fn(),
  countEvents: vi.fn(),
  count: null
}));
vi.mock('$lib/loaders/base.js', () => ({
  fetchEvents: loaders.fetchEvents,
  fetchEventsFromFirst: loaders.fetchEventsFromFirst,
  countEvents: loaders.countEvents
}));
vi.mock('$lib/helpers/relay-helper.js', () => ({
  getProfileLookupRelays: () => ['wss://lookup.example']
}));

const { useFollowGraph, FOLLOWER_CAP } = await import('$lib/stores/follow-graph.svelte.js');

const kind3 = (pubkey, follows) => ({
  kind: 3,
  pubkey,
  created_at: 1,
  tags: follows.map((p) => ['p', p])
});

describe('useFollowGraph', () => {
  let cleanup;
  beforeEach(() => {
    store.filters = [];
    loaders.fetchEvents.mockReset();
    loaders.fetchEvents.mockReturnValue({ subscribe: () => ({ unsubscribe: () => {} }) });
    loaders.fetchEventsFromFirst.mockReset();
    loaders.fetchEventsFromFirst.mockReturnValue({ subscribe: () => ({ unsubscribe: () => {} }) });
    loaders.count = new Subject();
    loaders.countEvents.mockReset();
    loaders.countEvents.mockReturnValue(loaders.count);
  });
  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  function mount(pubkey) {
    let get;
    cleanup = $effect.root(() => {
      get = useFollowGraph(() => pubkey);
    });
    flushSync();
    return () => get();
  }

  const followerListRequest = [
    ['wss://lookup.example'],
    { kinds: [3], '#p': [P], limit: FOLLOWER_CAP }
  ];

  it('asks for the person’s own list and a follower COUNT, not for the follower lists', () => {
    mount(P);
    expect(loaders.fetchEvents).toHaveBeenCalledWith(
      ['wss://lookup.example'],
      { kinds: [3], authors: [P], limit: 1 },
      { cache: true }
    );
    expect(loaders.countEvents).toHaveBeenCalledWith(['wss://lookup.example'], {
      kinds: [3],
      '#p': [P]
    });
    expect(loaders.fetchEventsFromFirst).not.toHaveBeenCalled();
    expect(store.filters).toEqual([{ kinds: [3], '#p': [P] }]);
  });

  it('shows the counted number, uncapped', () => {
    const get = mount(P);
    loaders.count.next(884);
    loaders.count.next(12889);
    loaders.count.complete();
    flushSync();
    expect(get()).toMatchObject({ followerCount: 12889, capped: false });
    expect(loaders.fetchEventsFromFirst).not.toHaveBeenCalled();
  });

  it('loads the follower lists (one relay at a time, capped) when the list is opened, once', () => {
    const get = mount(P);
    get().loadFollowers();
    get().loadFollowers();
    expect(loaders.fetchEventsFromFirst).toHaveBeenCalledTimes(1);
    expect(loaders.fetchEventsFromFirst).toHaveBeenCalledWith(...followerListRequest);
  });

  it('falls back to loading the lists when no relay can count', () => {
    mount(P);
    loaders.count.complete();
    expect(loaders.fetchEventsFromFirst).toHaveBeenCalledWith(...followerListRequest);
  });

  it('never shows fewer followers than the lists in the store', () => {
    const get = mount(P);
    loaders.count.next(1);
    store.timeline.next([kind3(A, [P]), kind3(B, [P])]);
    flushSync();
    expect(get().followerCount).toBe(2);
  });

  it('reads followers and following from the store as they arrive', () => {
    const get = mount(P);
    expect(get()).toMatchObject({ followers: [], following: [], capped: false });
    store.timeline.next([kind3(A, [P]), kind3(B, [P, A])]);
    store.replaceable.next(kind3(P, [A]));
    flushSync();
    expect(get()).toMatchObject({ followers: [A, B], following: [A], capped: false });
  });

  it('marks the follower count capped when the capped list is full and nothing was counted', () => {
    const get = mount(P);
    const many = Array.from({ length: FOLLOWER_CAP }, (_, i) =>
      kind3(i.toString(16).padStart(64, '0'), [P])
    );
    store.timeline.next(many);
    flushSync();
    expect(get().capped).toBe(true);
  });
});
