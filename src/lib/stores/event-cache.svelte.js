/**
 * Persistent event cache backed by nostr-idb (IndexedDB).
 * See docs/superpowers/specs/2026-04-24-persistent-event-cache-design.md
 *
 * The cache is ADDITIVE — if IDB fails to open or read, the app degrades
 * gracefully to network-only behavior (console.warn, no user-visible error).
 */

import { NostrIDB, getEventUID } from 'nostr-idb';
import { isAddressPointer, isEventPointer, persistEventsToCache } from 'applesauce-core/helpers';
import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
import { isChannelMeeting, withoutChannelMeetings } from '$lib/helpers/calendar-timing.js';

/**
 * Kinds we persist to IDB. See spec §"What gets persisted" for rationale.
 * Write filter applied inside persistEventsToCache's writer callback.
 */
const CACHEABLE_KINDS = new Set([
  0, // profiles
  3, // contact lists
  5, // NIP-09 deletions (required for correctness)
  10002, // NIP-65 relay lists
  10222, // community definitions
  30000, // follow sets (d=communities et al)
  30002, // app relay overrides
  30023, // long-form articles
  30142, // AMB educational resources
  30146, // learning modules (Termi's Selbstlernmodul; spec: wiki edufeed-learning-module)
  31922, // date-based calendar events
  31923, // time-based calendar events
  31924 // calendars
]);

/**
 * @param {number} kind
 * @returns {boolean}
 */
export function isCacheableKind(kind) {
  return CACHEABLE_KINDS.has(kind);
}

/**
 * The write filter: a cacheable kind, and never a channel meeting — a NIP-52
 * event h-tagged with a channel id lives on its group relay only and must
 * not outlive the channel session in IDB (it would resurface in generic
 * calendar views).
 *
 * @param {{kind: number, tags?: string[][]}} event
 * @returns {boolean}
 */
export function isCacheableEvent(event) {
  return CACHEABLE_KINDS.has(event.kind) && !isChannelMeeting(event);
}

/**
 * Singleton NostrIDB instance (exported for testability).
 * NostrIDB constructor signature is `(db?, opts?)` — we pass `undefined` for the
 * first arg so it opens the default IDB database itself.
 *
 * `undefined` in environments without IndexedDB (SSR/Node) so the module is
 * import-safe during SvelteKit prerender. All exported functions early-return
 * a graceful fallback when the singleton is unavailable.
 */
export const nostrIDB =
  typeof indexedDB !== 'undefined'
    ? new NostrIDB(undefined, {
        cacheIndexes: 1000,
        batchWrite: 100,
        writeInterval: 200,
        maxEvents: 20_000
      })
    : undefined;

// nostr-idb 5 stores a replaceable or addressable event under its address
// (getEventUID) but indexed its plain id in the in-memory index cache, so a
// filter read once in a session never found events of those kinds written
// later (calendar, lists, profiles) until a reload. Index by the storage key.
// shortcut: patches a nostr-idb 5 internal; nostr-idb 6 does this itself — drop it on that upgrade.
if (nostrIDB) {
  const addToIndexes = nostrIDB.indexCache.addEventToIndexes.bind(nostrIDB.indexCache);
  nostrIDB.indexCache.addEventToIndexes = (event) =>
    addToIndexes({ ...event, id: getEventUID(event) });
}

/**
 * Resolves when the cache is ready to accept reads and writes.
 * If IDB fails to open, resolves anyway — the app continues network-only.
 */
export const dbReady = (async () => {
  if (!nostrIDB) return; // SSR / no-IDB environment — silent no-op
  try {
    await nostrIDB.start();
    // Wire write-side: persistEventsToCache batches new events from the
    // event store into the writer callback. We filter inside the callback.
    // Use a 1s batch window so tests and the UI both flush quickly.
    persistEventsToCache(
      eventStore,
      async (events) => {
        // `hasEvent` re-checks membership at FLUSH time, not at insert time.
        // Events reach this callback through an rxjs buffer, so up to
        // `batchTime` passes between the insert and the write — long enough for
        // the event to have left the store again (a replaceable version being
        // superseded, a NIP-09 deletion). Persisting one of those writes an
        // event to IDB that the app no longer holds, and for a replaceable kind
        // that is worse than a leak: nostr-idb keys by `kind:pubkey:d`, so it
        // OVERWRITES the entry at that address and the cache-hit short-circuit
        // means no relay is ever asked to correct it.
        //
        // NOT reached by a failed optimistic publish, despite the shape
        // suggesting it. TestOER measured the timing in a browser: the fastest
        // possible failure — a relay answering OK:false — reports at
        // 1006-1015ms (5/5), because `getPublishRelays` does a relay-list
        // lookup before publishing even starts. The batch flushes at 1000ms, so
        // the write has always already happened. Deleting this guard left the
        // outcome identical in 5/5 trials. `uncacheEvent` is what handles that
        // path; this is the invariant for everything else. (#64)
        const cacheable = events.filter((e) => isCacheableEvent(e) && eventStore.hasEvent(e.id));
        if (cacheable.length === 0) return;
        await Promise.allSettled(cacheable.map((e) => nostrIDB.add(e)));
      },
      { batchTime: 1_000 }
    );
    // Mirror NIP-09 deletions into IDB. Kind 5s never reach `insert$`, so the
    // pipeline above cannot see them; without this, only the user's OWN
    // deletions (persisted explicitly via `cacheDeletion`) survive a reload,
    // and content another author deleted reappears from the cache on the next
    // boot until some surface fetches their kind 5s again.
    eventStore.deleteManager?.deleted$.subscribe((notification) => {
      syncDeletionToCache(notification);
    });
  } catch (err) {
    console.warn('[event-cache] IDB open failed; running network-only', err);
  }
})();

/**
 * Remove the target of a deletion from IDB, mirroring what the EventStore's
 * DeleteManager just did in memory. Applies the same guards as the store:
 * address pointers already carry the deleting author (applesauce drops a-tags
 * for other pubkeys), event pointers get `author` set to the deleter and must
 * match the stored event's pubkey, and a version newer than the deletion is
 * kept. Degrades to a no-op on any failure.
 *
 * @param {import('applesauce-core/event-store').DeleteEventNotification} notification
 * @returns {Promise<void>}
 */
async function syncDeletionToCache({ pointer, until }) {
  if (!nostrIDB) return;
  try {
    // A copy still sitting in nostr-idb's write queue would be written back
    // after the delete.
    await nostrIDB.writeQueue?.flush?.();
    if (isAddressPointer(pointer)) {
      const stored = await nostrIDB.replaceable(pointer.kind, pointer.pubkey, pointer.identifier);
      if (!stored || stored.created_at > until) return;
      await nostrIDB.deleteReplaceable(pointer.pubkey, pointer.kind, pointer.identifier);
    } else if (isEventPointer(pointer)) {
      // Not `query([{ ids }])`: nostr-idb resolves an ids filter against the
      // row KEY, which is the address for replaceables, so a calendar event or
      // resource deleted via e-tag would never be found. The `id` index is.
      const stored = (await nostrIDB.db?.getFromIndex('events', 'id', pointer.id))?.event;
      if (!stored || stored.created_at > until) return;
      if (pointer.author && stored.pubkey !== pointer.author) return;
      // Key by UID: a replaceable deleted via e-tag is stored under its address.
      await nostrIDB.deleteEvent(getEventUID(stored));
    }
  } catch (err) {
    console.warn('[event-cache] deletion sync failed', err);
  }
}

/**
 * How long a cache read may take before the loaders go on without it. The
 * cache is the FIRST stage of every address/event lookup (profiles, inline
 * previews, replaceables), so a read that does not answer blocks the relays
 * behind it; applesauce's own stage budget is seconds longer and a stalled
 * IndexedDB (seen on a profile with a 20k-event store) turned every lookup
 * into a long wait. A miss here only costs one relay request — the event
 * still lands in the cache through the write side.
 */
export const CACHE_READ_TIMEOUT_MS = 1_500;
let slowCacheWarnedAt = 0;

/**
 * Loader cache-request function. Returns events matching the filters from IDB.
 * Degrades to [] on any failure, and to [] when the read exceeds
 * `CACHE_READ_TIMEOUT_MS` (the query keeps running; its result is dropped).
 *
 * @param {import('nostr-tools').Filter[]} filters
 * @returns {Promise<import('nostr-tools').Event[]>}
 */
export async function cacheRequest(filters) {
  if (!nostrIDB) return [];
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(/** @type {null} */ (null)), CACHE_READ_TIMEOUT_MS);
  });
  try {
    const read = (async () => {
      await dbReady;
      return nostrIDB.query(filters);
    })();
    const events = await Promise.race([read, timeout]);
    if (events === null) {
      if (Date.now() - slowCacheWarnedAt > 60_000) {
        slowCacheWarnedAt = Date.now();
        console.warn(
          `[event-cache] cache read exceeded ${CACHE_READ_TIMEOUT_MS} ms, continuing without it`
        );
      }
      return [];
    }
    // Channel meetings cached before the write filter existed must not
    // resurface in generic views.
    return withoutChannelMeetings(events);
  } catch (err) {
    console.warn('[event-cache] cacheRequest failed', err);
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Persist a NIP-09 deletion (kind 5) event to IDB.
 *
 * The EventStore routes kind 5 events straight to its DeleteManager and never
 * emits them on `insert$`, so the `persistEventsToCache` write pipeline (which
 * only listens to `insert$`) never sees them. Without this, a deletion filters
 * its target in-memory but is gone on the next reload — the still-cached
 * original is read back and the "deleted" content reappears. Deletion helpers
 * call this right after `eventStore.add(deletion)` so `hydrateDeletions()` can
 * replay it on the next boot. Degrades to a no-op on any failure.
 *
 * @param {import('nostr-tools').Event} event - A signed kind 5 deletion event.
 * @returns {Promise<void>}
 */
export async function cacheDeletion(event) {
  if (!nostrIDB) return;
  try {
    await dbReady;
    await nostrIDB.add(event);
  } catch (err) {
    console.warn('[event-cache] cacheDeletion failed', err);
  }
}

/**
 * Remove a single event from IDB — the one delete this module has besides
 * `clear()`, which wipes everything.
 *
 * Needed because the cache pipeline is otherwise insert-only, while
 * `publishEventOptimistic` removes an event from the EventStore when no relay
 * accepted it. `eventStore.remove` cannot reach IDB, so the event stays cached
 * forever, and for a replaceable kind that is worse than a leak: nostr-idb keys
 * by `kind:pubkey:d`, so the phantom OVERWRITES the last good version at that
 * address and the cache-hit short-circuit means no relay is ever asked to
 * correct it. A failed edit would then render forever. (#64)
 *
 * Two details make this safe rather than a blunt delete:
 *  - it keys by `getEventUID`, the same key nostr-idb writes under. Passing
 *    `event.id` would silently match nothing for exactly the replaceable kinds
 *    that matter, since their key is the address, not the id;
 *  - it deletes only when the stored entry IS this event. Something newer may
 *    legitimately occupy the address by now, and dropping that would turn a
 *    phantom-removal into cache loss.
 *
 * Pending writes are flushed first: `nostrIDB.add` queues, and an event still
 * sitting in that queue would be written back after the delete.
 *
 * Degrades to a no-op on any failure.
 *
 * @param {import('nostr-tools').Event} event - The signed event to un-cache.
 * @returns {Promise<void>}
 */
export async function uncacheEvent(event) {
  if (!nostrIDB) return;
  try {
    await dbReady;
    await nostrIDB.writeQueue?.flush?.();
    const uid = getEventUID(event);
    const stored = await nostrIDB.event(uid);
    if (stored?.id !== event.id) return;
    await nostrIDB.deleteEvent(uid);
  } catch (err) {
    console.warn('[event-cache] uncacheEvent failed', err);
  }
}

/**
 * Write a single event straight to IDB, bypassing the `insert$` pipeline.
 *
 * Needed for exactly one case: putting a version back after `uncacheEvent`
 * deleted the phantom that replaced it. Going through `eventStore.add` is not
 * enough there, because `persistEventsToCache` drops anything carrying the
 * from-cache marker:
 *
 * ```js
 * // applesauce-core/dist/helpers/event-cache.js
 * filter((e) => !isFromCache(e))
 * ```
 *
 * A predecessor that reached the app through `cacheRequest` carries
 * `Symbol.for('from-cache')`, so re-adding that same object is silently not
 * persisted. The marker's premise — it is already in the cache, no need to
 * write it back — was true when it was set and is FALSE by the time we restore,
 * because we just deleted that row. And the marker is not something you can
 * spread away: object spread copies own enumerable symbol properties.
 *
 * Writing directly also avoids depending on an applesauce internal keeping its
 * current shape. The caller still does `eventStore.add` for the in-memory/UI
 * side; this only covers the durable side. (#64, found by TestOER on `dev`)
 *
 * Honours CACHEABLE_KINDS, which the `insert$` writer applies too — a direct
 * write must not smuggle in a kind we deliberately do not persist.
 *
 * Degrades to a no-op on any failure.
 *
 * @param {import('nostr-tools').Event} event - The signed event to persist.
 * @returns {Promise<void>}
 */
export async function recacheEvent(event) {
  if (!nostrIDB) return;
  if (!isCacheableEvent(event)) return;
  try {
    await dbReady;
    await nostrIDB.add(event);
    await nostrIDB.writeQueue?.flush?.();
  } catch (err) {
    console.warn('[event-cache] recacheEvent failed', err);
  }
}

/**
 * Replay cached NIP-09 deletion events (kind 5) into the event store on boot.
 *
 * nostr-idb has no deletion semantics — it stores events blindly. The
 * `deleted$` sync above removes a deleted row once the deletion is seen, but a
 * deletion that arrives BEFORE its target is cached still needs replaying: The applesauce EventStore filters
 * deleted events only for deletions it knows about (its DeleteManager). On a
 * fresh reload the store starts empty, so without replaying the cached kind 5
 * events the content loaders read deleted events back from cache and they
 * reappear. Loading the deletions first means any deleted event subsequently
 * added (from cache or network) is rejected / removed by the store.
 *
 * @returns {Promise<void>}
 */
export async function hydrateDeletions() {
  if (!nostrIDB) return;
  try {
    await dbReady;
    const deletions = await nostrIDB.query([{ kinds: [5] }]);
    for (const event of deletions) {
      eventStore.add(event);
    }
  } catch (err) {
    console.warn('[event-cache] hydrateDeletions failed', err);
  }
}

/**
 * Total number of events currently in the cache.
 *
 * nostr-idb's getIdsForFilter throws on a fully-empty filter `{}`, so we
 * enumerate cacheable kinds. Uses query() (not count()) so events still in
 * nostr-idb's write queue are included.
 *
 * @returns {Promise<number>}
 */
export async function count() {
  if (!nostrIDB) return 0;
  try {
    await dbReady;
    const events = await nostrIDB.query([{ kinds: Array.from(CACHEABLE_KINDS) }]);
    return events.length;
  } catch (err) {
    console.warn('[event-cache] count failed', err);
    return 0;
  }
}

/**
 * Drop all events from the cache. EventStore memory is untouched.
 *
 * deleteAllEvents() empties the IDB store + indexCache + eventMap, but does
 * NOT drain nostr-idb's pending write queue. We clear the queue too so that
 * any events added since the last flush don't reappear on the next query.
 *
 * @returns {Promise<void>}
 */
export async function clear() {
  if (!nostrIDB) return;
  try {
    await dbReady;
    nostrIDB.writeQueue?.clear?.();
    await nostrIDB.deleteAllEvents();
  } catch (err) {
    console.warn('[event-cache] clear failed', err);
  }
}

/**
 * Eagerly hydrate the event store with identity-related events for the
 * active user on boot. See spec §"Lifecycle / Identity warm-up".
 *
 * Reads own kind 3, 10002, 30002, 30000 from IDB, then reads kind 0 for
 * every pubkey p-tagged in the user's kind 3 contact list.
 *
 * No-op when activeUserPubkey is null/undefined (anonymous browsing).
 *
 * @param {{ activeUserPubkey: string | null | undefined }} opts
 * @returns {Promise<void>}
 */
export async function warmIdentity({ activeUserPubkey }) {
  if (!activeUserPubkey) return;
  if (!nostrIDB) return;
  try {
    await dbReady;

    // Step 1: load own identity events
    const ownEvents = await nostrIDB.query([
      { kinds: [3, 10002, 30002, 30000], authors: [activeUserPubkey] }
    ]);
    for (const event of ownEvents) {
      eventStore.add(event);
    }

    // Step 2: extract friend pubkeys from kind 3 contact list
    const contactList = ownEvents.find((e) => e.kind === 3);
    if (!contactList) return;
    const friendPubkeys = contactList.tags
      .filter((t) => t[0] === 'p' && typeof t[1] === 'string')
      .map((t) => t[1]);
    if (friendPubkeys.length === 0) return;

    // Step 3: bulk-load friend profiles (kind 0)
    const profiles = await nostrIDB.query([{ kinds: [0], authors: friendPubkeys }]);
    for (const profile of profiles) {
      eventStore.add(profile);
    }
  } catch (err) {
    console.warn('[event-cache] warmIdentity failed', err);
  }
}
