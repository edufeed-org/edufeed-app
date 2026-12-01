/**
 * Pure helpers for OS-level (browser Notification API) toasts. Shared by the
 * Concord channel toasts, the DM toasts and the inbox toasts so every source
 * applies the same suppression rules — each branch is unit-tested in
 * system-notifications.test.js.
 */

/**
 * The complete OS-toast gate, pure so every branch is unit-testable.
 * `startTime` is the service start in unix SECONDS (cache-replay guard);
 * `lastToastAt`/`now` are Date.now() MILLISECONDS (throttle).
 *
 * `level`/`isMention` are the per-channel Concord levels; sources without
 * levels (DMs, inbox) leave them out and get 'all'. `isActiveChannel` is
 * "the user is looking at the surface this item lands on" — a visible tab on
 * that surface never toasts, the badge there is enough.
 * @param {{createdAt: number, isMention?: boolean, level?: 'all'|'mentions'|'nothing',
 *   enabled: boolean, permissionGranted: boolean, tabVisible: boolean,
 *   isActiveChannel: boolean, marker: number, startTime: number,
 *   lastToastAt: number, now: number, throttleMs?: number}} args
 * @returns {boolean}
 */
export function shouldToast(args) {
  const throttleMs = args.throttleMs ?? 30_000;
  const level = args.level ?? 'all';
  if (!args.enabled || !args.permissionGranted) return false;
  if (level === 'nothing') return false;
  if (level === 'mentions' && !args.isMention) return false;
  if (args.createdAt <= args.marker) return false;
  if (args.createdAt <= args.startTime) return false;
  if (args.tabVisible && args.isActiveChannel) return false;
  if (args.now - args.lastToastAt < throttleMs) return false;
  return true;
}

/**
 * Whether the browser can show OS notifications at all (SSR, tests and
 * some in-app browsers have no Notification API).
 * @returns {boolean}
 */
export function notificationsSupported() {
  return typeof Notification !== 'undefined';
}

/**
 * Which surface a pathname belongs to, for the "already looking at it"
 * suppression: '/c/messages' (and sub-paths) is the DM view, '/c/inbox' the
 * notification inbox. Everything else is neither.
 * @param {string} pathname
 * @returns {'dm' | 'inbox' | null}
 */
export function surfaceForPath(pathname) {
  const path = pathname.replace(/\/+$/, '');
  if (path === '/c/messages' || path.startsWith('/c/messages/')) return 'dm';
  if (path === '/c/inbox' || path.startsWith('/c/inbox/')) return 'inbox';
  return null;
}

/**
 * The gate of the new-message sound: only while the user is away from the
 * app (tab hidden, or its window without focus: a window behind another one
 * still counts as visible to the browser), never for history loaded at start, and once for a
 * burst. `createdAt`/`startTime` are unix SECONDS, `lastAt`/`now` Date.now()
 * MILLISECONDS.
 * @param {{enabled: boolean, away: boolean, createdAt: number,
 *   startTime: number, lastAt: number, now: number, gapMs?: number}} args
 * @returns {boolean}
 */
export function shouldPlaySound(args) {
  return (
    args.enabled &&
    args.away &&
    args.createdAt > args.startTime &&
    args.now - args.lastAt >= (args.gapMs ?? 3000)
  );
}

/**
 * A page title with the unread count in front: "(3) Edufeed". Replaces a
 * count that is already there, removes it at zero.
 * @param {string} title
 * @param {number} count
 * @returns {string}
 */
export function titleWithCount(title, count) {
  const base = title.replace(/^\(\d+\+?\) /, '');
  return count > 0 ? `(${count > 99 ? '99+' : count}) ${base}` : base;
}
