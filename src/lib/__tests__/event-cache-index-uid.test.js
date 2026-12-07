/** @vitest-environment jsdom */
// nostr-idb 5 stores an addressable or replaceable event under its address
// (kind:pubkey:d) but put its plain id into the in-memory index cache. Once a
// filter had been read (and its index cached), events written later for that
// filter were looked up by the wrong key: every read in the same session came
// back without them, until a reload rebuilt the index from the database.
// nostr-idb 6 indexes by the storage key itself; this guards that it stays so.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { EventStore } from 'applesauce-core';

/** @type {EventStore} */
let mockEventStore;
vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  get eventStore() {
    return mockEventStore;
  },
  pool: {}
}));

const calendarEvent = (/** @type {number} */ i) => ({
  id: String(i).padStart(64, '0'),
  kind: 31923,
  pubkey: 'p'.repeat(64),
  created_at: 1000 + i,
  tags: [
    ['d', `event-${i}`],
    ['title', `T${i}`],
    ['start', '2000000000']
  ],
  content: '',
  sig: 's'.repeat(128)
});

describe('event cache reads within one session', () => {
  beforeEach(async () => {
    mockEventStore = new EventStore();
    mockEventStore.verifyEvent = () => true;
    const FDBFactory = (await import('fake-indexeddb/lib/FDBFactory')).default;
    globalThis.indexedDB = /** @type {IDBFactory} */ (/** @type {unknown} */ (new FDBFactory()));
    vi.resetModules();
  });

  it('finds addressable events written after the filter was first read', async () => {
    const { dbReady, nostrIDB, cacheRequest } = await import('$lib/stores/event-cache.svelte.js');
    await dbReady;
    const filters = [{ kinds: [31923] }];

    expect(await cacheRequest(filters)).toHaveLength(0); // caches the (empty) kind index

    for (let i = 0; i < 3; i++) await nostrIDB?.add(calendarEvent(i));
    await new Promise((resolve) => setTimeout(resolve, 800)); // past the write queue

    const read = await cacheRequest(filters);
    expect(read.map((e) => e.id).sort()).toEqual([0, 1, 2].map((i) => calendarEvent(i).id));
  });
});
