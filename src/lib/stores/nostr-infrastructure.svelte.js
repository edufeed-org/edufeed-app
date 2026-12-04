/**
 * Nostr Infrastructure - Core stores and pool
 * Relay configuration is managed via runtimeConfig (from .env)
 */
import { EventStore } from 'applesauce-core';
import { LatestDeleteManager } from '$lib/helpers/latest-delete-manager.js';
import { RelayPool } from 'applesauce-relay';
import { relayLiveness } from '$lib/stores/relay-liveness.js';
// Side-effect: registers CommentsModel, casts, and other mixins on EventStore
import 'applesauce-common';

// The DeleteManager is created here and exposed on the store so the persistent
// event cache can mirror NIP-09 deletions into IDB: kind 5 events go straight
// to the manager and never appear on `insert$`, and the store keeps its own
// reference private. Attached as a property (not a separate export) so the
// many tests that mock this module with a bare `eventStore` keep working.
const deleteManager = new LatestDeleteManager();
export const eventStore = Object.assign(new EventStore({ deleteManager }), { deleteManager });

// The store checks the signature BEFORE it looks for a duplicate, so one event
// arriving from six relays was verified six times (2.4 s of a /discover load on
// a slow device). An id the store holds was verified when it went in, and
// add() hands back that stored instance, never the incoming copy.
/** @type {(event: any) => boolean} */
let verifySignature = eventStore.verifyEvent ?? (() => true);
eventStore.verifyEvent = (/** @type {any} */ event) =>
  eventStore.hasEvent(event.id) || verifySignature(event);

/**
 * Swap in the WebAssembly secp256k1 verifier: 5x faster than the JS one, which
 * was the largest main-thread cost of a feed load. Until it has loaded (and if
 * it fails to), the JS verifier keeps checking.
 */
export async function loadWasmVerifier() {
  const [{ setNostrWasm, verifyEvent }, { initNostrWasm }] = await Promise.all([
    import('nostr-tools/wasm'),
    import('nostr-wasm/gzipped')
  ]);
  setNostrWasm(await initNostrWasm());
  verifySignature = verifyEvent;
}
if (typeof window !== 'undefined') {
  loadWasmVerifier().catch((err) => console.warn('[nostr] wasm verifier unavailable:', err));
}

// Svelte 5 deep-proxies every object whose prototype is Object.prototype (or
// Array.prototype) when it lands in `$state`, and its proxy rejects the
// non-enumerable symbol properties applesauce memoizes onto events
// (`state_descriptors_fixed` — the whole route dies on the first helper call).
// Giving every stored event its own prototype makes it a non-plain object
// Svelte leaves alone, wherever a component ends up holding it. Nothing else
// changes: no own properties, JSON/spread/structuredClone/verifyEvent see the
// same event. `insert$` fires synchronously inside `add()`, and the store
// hands out its single instance per id, so consumers only ever see marked
// events. Events that never pass the store (direct relay reads) still need
// `$state.raw` — see state-raw-events.test.js.
export const NOSTR_EVENT_PROTOTYPE = Object.freeze(Object.create(Object.prototype));
eventStore.insert$.subscribe((event) => {
  if (Object.getPrototypeOf(event) === Object.prototype)
    Object.setPrototypeOf(event, NOSTR_EVENT_PROTOTYPE);
});
// v6: eoseTimeout was removed. Per-request completion is handled by
// group.request()'s default complete strategy (v7: completeAfterIdle) plus the
// explicit timeout passed by timedPool (loaders/base.js).
//
//
// Relay liveness (stores/relay-liveness.js) observes the pool's connections
// and parks relays that fail to connect. It is deliberately NOT the pool's
// `liveness` option — that would filter every pool-level request, which
// breaks the timeline loader (a skipped relay reads as exhausted), standing
// group subscriptions (filtered once, never re-admitted) and the
// confirmed-absence verdicts. One-shot `timedPool` requests skip parked
// relays via `skipParkedRelays`; everything else decides for itself. State is
// restored from localStorage in the browser; evidence collected while loading
// wins over stored state.
export const pool = new RelayPool();
relayLiveness.connectToPool(pool);
if (typeof window !== 'undefined') {
  relayLiveness.load().catch((err) => console.warn('[relay-liveness] load failed:', err));
}
