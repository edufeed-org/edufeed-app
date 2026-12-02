// Test stand-in for $lib/services/live-subscription.js: the service tests
// mock the pool as `pool.group(relays).subscription(filters)` and assert on
// which relays and filters a standing stream asks. This maps openLive onto
// that mock; the real per-relay reopen logic has its own test
// (live-subscription.test.js).
import { pool } from '$lib/stores/nostr-infrastructure.svelte';

/** Every openLive call, as asked (filters may be a function, opts as passed). */
export const liveCalls = /** @type {any[]} */ ([]);

/**
 * @param {string[]} relays
 * @param {any} filters
 * @param {(value: any) => void} onValue
 * @param {any} [opts]
 */
export function openLive(relays, filters, onValue, opts) {
  liveCalls.push({ relays, filters, opts });
  const asked = typeof filters === 'function' ? filters(false) : filters;
  const sub = /** @type {any} */ (pool)
    .group(relays)
    .subscription(asked)
    .subscribe({ next: onValue });
  return () => sub?.unsubscribe?.();
}
