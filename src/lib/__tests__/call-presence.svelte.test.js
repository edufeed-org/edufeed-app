// @ts-nocheck
/** @vitest-environment jsdom */
/* eslint-disable no-undef -- $effect.root is a Svelte rune, available in .svelte.test.js context */
/**
 * useCallPresence — live kind-39004 ("who is in the AV room") for one
 * group, pinned to the relay's NIP-11 key the same way kind-39000 is
 * (channel-metadata.svelte.js): no request until the key race settles,
 * pinned once the key is known, unpinned only after the window expires with
 * no NIP-11 answer, and a forged event never counted even if it slips past
 * the REQ.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';
import { Subject } from 'rxjs';

/** @type {{ info: Record<string, Subject<any>>, auth: Record<string, Subject<any>>, subs: Array<{url: string, filters: any[], stream: Subject<any>, unsubscribed: boolean}> }} */
const holders = { info: {}, auth: {}, subs: [] };
const authenticateOnce = vi.fn(async () => ({ ok: true }));
vi.mock('$lib/groups/relay-auth.js', () => ({
  authenticateOnce: (/** @type {any[]} */ ...a) => authenticateOnce(...a)
}));
vi.mock('$lib/stores/accounts.svelte', () => ({
  useActiveUser: () => () => ({ pubkey: 'a'.repeat(64), signer: { signEvent: async () => ({}) } })
}));

vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  pool: {
    relay: (/** @type {string} */ url) => ({
      information$: (holders.info[url] ??= new Subject()),
      authenticated$: (holders.auth[url] ??= new Subject()),
      authenticated: false,
      subscription: (/** @type {any[]} */ filters) => {
        const stream = new Subject();
        const entry = { url, filters, stream, unsubscribed: false };
        holders.subs.push(entry);
        return {
          subscribe: (/** @type {any} */ handlers) => {
            const sub = stream.subscribe(handlers);
            return {
              unsubscribe: () => {
                entry.unsubscribed = true;
                sub.unsubscribe();
              }
            };
          }
        };
      }
    })
  }
}));

import { useCallPresence } from '$lib/groups/call-presence.svelte.js';

const RELAY = 'wss://groups.example/';
const KEY = 'ab'.repeat(32);
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const pointer = { id: 'room-1', relay: RELAY };

/** @param {string} signer @param {string[]} participants @param {number} createdAt */
function presence(signer, participants, createdAt) {
  return {
    kind: 39004,
    pubkey: signer,
    created_at: createdAt,
    tags: [['d', 'room-1'], ...participants.map((p) => ['participant', p])]
  };
}

beforeEach(() => {
  holders.info = {};
  holders.auth = {};
  holders.subs = [];
  authenticateOnce.mockClear();
  vi.useFakeTimers();
});

describe('useCallPresence', () => {
  it('opens nothing while the pointer getter returns null', () => {
    const cleanup = $effect.root(() => {
      useCallPresence(() => null);
    });
    flushSync();
    vi.advanceTimersByTime(2_100);
    flushSync();
    expect(holders.subs).toHaveLength(0);
    cleanup();
  });

  it('keeps its one subscription when the pointer object is re-created with the same room', () => {
    // A parent that rebuilds `{id, relay}` on every re-render (each incoming
    // chat message) restarted the watch each time: 400+ REQs within a second.
    let current = $state.raw({ id: 'room-1', relay: RELAY });
    const cleanup = $effect.root(() => {
      useCallPresence(() => current);
    });
    flushSync();
    holders.info[RELAY].next({ self: KEY });
    flushSync();
    for (let i = 0; i < 5; i++) {
      current = { id: 'room-1', relay: RELAY };
      flushSync();
      holders.info[RELAY].next({ self: KEY });
    }
    expect(holders.subs).toHaveLength(1);
    expect(holders.subs[0].unsubscribed).toBe(false);

    current = { id: 'room-2', relay: RELAY };
    flushSync();
    holders.info[RELAY].next({ self: KEY });
    expect(holders.subs).toHaveLength(2);
    expect(holders.subs[0].unsubscribed).toBe(true);
    cleanup();
  });

  it('subscribes only once the relay key is known, pinned to that key', () => {
    let read = () => ({ participants: [], answered: false });
    const cleanup = $effect.root(() => {
      read = useCallPresence(() => pointer);
    });
    flushSync();
    expect(holders.subs).toHaveLength(0);
    expect(read().answered).toBe(false);

    holders.info[RELAY].next({ self: KEY });
    flushSync();
    expect(holders.subs).toHaveLength(1);
    expect(holders.subs[0].filters).toEqual([{ kinds: [39004], '#d': ['room-1'], authors: [KEY] }]);
    cleanup();
  });

  it('subscribes unpinned once the race window expires without a NIP-11 answer', () => {
    const cleanup = $effect.root(() => {
      useCallPresence(() => pointer);
    });
    flushSync();
    vi.advanceTimersByTime(2_100);
    flushSync();
    expect(holders.subs).toHaveLength(1);
    expect(holders.subs[0].filters[0].authors).toBeUndefined();
    cleanup();
  });

  it('counts a relay-signed 39004 and ignores a forged one, then marks answered on EOSE', () => {
    let read = () => ({ participants: /** @type {string[]} */ ([]), answered: false });
    const cleanup = $effect.root(() => {
      read = useCallPresence(() => pointer);
    });
    flushSync();
    holders.info[RELAY].next({ self: KEY });
    flushSync();
    const { stream } = holders.subs[0];

    stream.next(presence('f'.repeat(64), [A, B], 100));
    flushSync();
    expect(read().participants).toEqual([]);

    stream.next(presence(KEY, [A], 100));
    flushSync();
    expect(read().participants).toEqual([A]);
    expect(read().answered).toBe(false);

    stream.next('EOSE');
    flushSync();
    expect(read().answered).toBe(true);
    cleanup();
  });

  it('keeps only the newest event: a later one replaces, an older one is ignored', () => {
    let read = () => ({ participants: /** @type {string[]} */ ([]), answered: false });
    const cleanup = $effect.root(() => {
      read = useCallPresence(() => pointer);
    });
    flushSync();
    holders.info[RELAY].next({ self: KEY });
    flushSync();
    const { stream } = holders.subs[0];

    stream.next(presence(KEY, [A], 200));
    stream.next(presence(KEY, [A, B], 300));
    flushSync();
    expect(read().participants).toEqual([A, B]);

    stream.next(presence(KEY, [], 250));
    flushSync();
    expect(read().participants).toEqual([A, B]);

    stream.next(presence(KEY, [], 400));
    flushSync();
    expect(read().participants).toEqual([]);
    cleanup();
  });

  it('tears the subscription down and clears state when the pointer goes away', () => {
    let current = $state.raw(/** @type {any} */ (pointer));
    let read = () => ({ participants: /** @type {string[]} */ ([]), answered: false });
    const cleanup = $effect.root(() => {
      read = useCallPresence(() => current);
    });
    flushSync();
    holders.info[RELAY].next({ self: KEY });
    flushSync();
    holders.subs[0].stream.next(presence(KEY, [A], 100));
    flushSync();
    expect(read().participants).toEqual([A]);

    current = null;
    flushSync();
    expect(holders.subs[0].unsubscribed).toBe(true);
    expect(read().participants).toEqual([]);
    cleanup();
  });
});

describe('useCallPresence after the pool gave up', () => {
  it('reopens the subscription after 5 s and takes the replayed list', async () => {
    let read = () => ({ participants: /** @type {string[]} */ ([]), answered: false });
    const cleanup = $effect.root(() => {
      read = useCallPresence(() => pointer);
    });
    flushSync();
    holders.info[RELAY].next({ self: KEY });
    flushSync();
    holders.subs[0].stream.next(presence(KEY, [A], 100));
    flushSync();
    expect(read().participants).toEqual([A]);
    holders.subs[0].stream.error(new Error('closed'));
    flushSync();
    expect(read().answered).toBe(true);
    expect(holders.subs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(holders.subs).toHaveLength(2);
    expect(holders.subs[1].filters).toEqual(holders.subs[0].filters);
    holders.subs[1].stream.next(presence(KEY, [A, B], 200));
    flushSync();
    expect(read().participants).toEqual([A, B]);
    cleanup();
    expect(holders.subs[1].unsubscribed).toBe(true);
  });
});

describe('useCallPresence and NIP-42', () => {
  it('reopens the subscription once the relay connection is authenticated (the private list was withheld before)', () => {
    let read = () => ({ participants: /** @type {string[]} */ ([]), answered: false });
    const cleanup = $effect.root(() => {
      read = useCallPresence(() => pointer);
    });
    flushSync();
    holders.info[RELAY].next({ self: KEY });
    flushSync();
    expect(holders.subs).toHaveLength(1);
    holders.subs[0].stream.next('EOSE');
    flushSync();
    expect(read().participants).toEqual([]);
    holders.auth[RELAY].next(true);
    flushSync();
    expect(holders.subs).toHaveLength(2);
    expect(holders.subs[0].unsubscribed).toBe(true);
    holders.subs[1].stream.next(presence(KEY, [A], 100));
    flushSync();
    expect(read().participants).toEqual([A]);
    // still authenticated: no flapping
    holders.auth[RELAY].next(true);
    flushSync();
    expect(holders.subs).toHaveLength(2);
    cleanup();
  });

  it('authenticates the fresh connection before a reopen after the pool gave up', async () => {
    const cleanup = $effect.root(() => {
      useCallPresence(() => pointer);
    });
    flushSync();
    holders.info[RELAY].next({ self: KEY });
    flushSync();
    holders.subs[0].stream.error(new Error('closed'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(authenticateOnce).toHaveBeenCalledTimes(1);
    expect(holders.subs).toHaveLength(2);
    cleanup();
  });
});
