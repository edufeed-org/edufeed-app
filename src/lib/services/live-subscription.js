/**
 * Standing subscriptions for the app-wide streams (inbox, DMs, unread).
 *
 * A `pool.group(relays).subscription()` leg whose relay stays away longer than
 * the pool's few reconnect attempts ends silently — after a laptop sleep or a
 * relay outage the bell and the DM badge stayed quiet until a reload. Here
 * every relay gets its own leg through `resubscribing` (reopened with backoff),
 * and all legs are reopened at once when the tab returns from a long sleep or
 * the browser reports the network back, instead of waiting out the backoff.
 *
 * Filters are sent unchanged on every reopen: their `since` covers the gap,
 * the EventStore drops what it already has. A stream without `since` passes a
 * function instead, so a reopen does not download its whole history again.
 */
import { pool } from '$lib/stores/nostr-infrastructure.svelte';
import { resubscribing } from '$lib/groups/relay-subscription.js';

/** Hidden for longer than this, the sockets are not trusted any more. */
export const WAKE_AFTER_HIDDEN_MS = 30_000;

/**
 * @param {string[]} relays
 * @param {import('nostr-tools').Filter[] | ((reopened: boolean) => import('nostr-tools').Filter[])} filters
 *   a function is asked on every open, `reopened` false only for a relay's first
 * @param {(value: any) => void} onValue events and the relay's 'EOSE' marker
 * @param {{beforeReopen?: (url: string) => Promise<unknown>}} [opts]
 *   `beforeReopen`: awaited before a leg is reopened, after a failure or a
 *   wake-up, never before the first open (NIP-42
 *   on a relay that never challenges, see relay-subscription.js)
 * @returns {() => void} stop
 */
export function openLive(relays, filters, onValue, opts = {}) {
  let stopped = false;
  /** @type {Array<() => void>} */
  let legs = [];
  const before = opts.beforeReopen;
  /**
   * @param {string} url
   * @param {boolean} [reopened]
   */
  const openLeg = (url, reopened = false) =>
    resubscribing(
      () => {
        const asked = typeof filters === 'function' ? filters(reopened) : filters;
        reopened = true;
        return pool.relay(url).subscription(asked);
      },
      { next: onValue },
      before ? { beforeReopen: () => before(url) } : {}
    );
  // A wake-up reopen is a reopen too: the handshake first, where one is asked for.
  const restart = () => {
    for (const stop of legs) stop();
    /** @type {Array<() => void>} */
    const round = [];
    legs = round;
    for (const url of relays) {
      if (!before) {
        round.push(openLeg(url, true));
        continue;
      }
      Promise.resolve()
        .then(() => before(url))
        .catch(() => {})
        .then(() => {
          // Stopped, or another restart began meanwhile: that round owns the legs.
          if (!stopped && legs === round) round.push(openLeg(url, true));
        });
    }
  };

  let hiddenAt = 0;
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
    } else if (hiddenAt && Date.now() - hiddenAt > WAKE_AFTER_HIDDEN_MS) {
      hiddenAt = 0;
      restart();
    }
  };

  legs = relays.map((url) => openLeg(url));
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', restart);
  }
  return () => {
    stopped = true;
    for (const stop of legs) stop();
    legs = [];
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', restart);
    }
  };
}
