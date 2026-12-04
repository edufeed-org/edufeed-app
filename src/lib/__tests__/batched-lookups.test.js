/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EMPTY } from 'rxjs';

/** @type {Array<{relays: string[], filters: any[]}>} */
const requests = [];
vi.mock('$lib/stores/nostr-infrastructure.svelte', async () => {
  const { EventStore } = await import('applesauce-core');
  return {
    eventStore: new EventStore(),
    pool: {
      request: (/** @type {string[]} */ relays, /** @type {any[]} */ filters) => {
        requests.push({ relays, filters: [filters].flat() });
        return EMPTY;
      },
      relay: () => ({})
    }
  };
});
vi.mock('$lib/stores/event-cache.svelte.js', () => ({ cacheRequest: async () => [] }));
vi.mock('$lib/stores/relay-liveness.js', () => ({
  relayLiveness: { filter: (/** @type {string[]} */ r) => r, online: [] },
  skipParkedRelays: (/** @type {any} */ _l, /** @type {string[]} */ r) => r,
  watchConnectDeadline: () => {}
}));

import { fetchLicencesOf, fetchRsvpsOf } from '$lib/loaders/base.js';

const RELAYS = ['wss://a.example/'];
const settle = () => new Promise((resolve) => setTimeout(resolve, 250));

describe('batched per-card lookups', () => {
  beforeEach(() => {
    requests.length = 0;
  });

  it('asks one REQ for the licences of many images', async () => {
    for (let i = 0; i < 30; i++) fetchLicencesOf(`${i}`.padStart(64, '0'), RELAYS).subscribe();
    await settle();
    expect(requests).toHaveLength(1);
    expect(requests[0].filters[0].kinds).toEqual([1063]);
    expect(requests[0].filters[0]['#x']).toHaveLength(30);
  });

  it('asks RSVPs for many calendar events in batches of 20 addresses', async () => {
    for (let i = 0; i < 30; i++) fetchRsvpsOf(`31923:${'a'.repeat(64)}:${i}`, RELAYS).subscribe();
    await settle();
    expect(requests).toHaveLength(2);
    expect(requests.map((r) => r.filters[0]['#a'].length).sort()).toEqual([10, 20]);
    expect(requests[0].filters[0].kinds).toEqual([31925]);
  });
});
