// @ts-nocheck
/** @vitest-environment jsdom */
// The store's loading effect read `singletons` inside its (synchronously
// called) subscription callbacks, so every list event that arrived re-ran the
// effect: tear down, subscribe again, ask the write relays again. Eight
// rounds per page load for an account with seven lists.
import { describe, it, expect, vi } from 'vitest';
import { flushSync } from 'svelte';

const ME = 'f'.repeat(64);
const doubles = vi.hoisted(() => ({ replaceables: new Map(), fetches: 0 }));

vi.mock('$lib/stores/accounts.svelte', async () => {
  const { BehaviorSubject } = await import('rxjs');
  return { manager: { active$: new BehaviorSubject({ pubkey: 'f'.repeat(64) }) } };
});
vi.mock('$lib/stores/nostr-infrastructure.svelte', async () => {
  const { BehaviorSubject } = await import('rxjs');
  return {
    eventStore: {
      // Like the real store: answers synchronously on subscribe.
      replaceable: (kind) => {
        if (!doubles.replaceables.has(kind))
          doubles.replaceables.set(kind, new BehaviorSubject(undefined));
        return doubles.replaceables.get(kind);
      },
      model: () => new BehaviorSubject([])
    }
  };
});
vi.mock('$lib/services/relay-service.svelte.js', () => ({
  getWriteRelays: async () => ['wss://write.example/']
}));
vi.mock('$lib/loaders/base.js', async () => {
  const { NEVER } = await import('rxjs');
  return {
    fetchEvents: () => {
      doubles.fetches++;
      return NEVER;
    }
  };
});

import { useList } from '$lib/stores/personal-lists.svelte.js';

const settle = async () => {
  flushSync();
  await new Promise((resolve) => setTimeout(resolve, 0));
  flushSync();
};

describe('personal-lists store', () => {
  it('asks the relays once, however many list events arrive afterwards', async () => {
    const read = useList(3);
    await settle();
    expect(doubles.fetches).toBe(1);

    for (const kind of [3, 10000, 10002]) {
      doubles.replaceables.get(kind).next({ id: `e${kind}`, kind, pubkey: ME, tags: [] });
      await settle();
    }
    expect(read()?.id).toBe('e3');
    expect(doubles.fetches).toBe(1);
  });
});
