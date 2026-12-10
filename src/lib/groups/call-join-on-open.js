import { flatChannelKey } from './community-pointer.js';

// "Open the join lobby when this channel's chat appears": set by the guest
// link page when it sends a member on to the channel (CallLanding), taken
// once by the channel chat (GroupChat). A plain one-shot, not a URL param:
// nothing to strip from the address, and the /c layout's hidden twin copies
// of the chat cannot each act on it.

// flatChannelKey: the link may name the plain host while the chat inside a
// community names its endpoint (wss://host/c/<root>) — one channel.
const MAX_AGE_MS = 30_000;
/** @type {{key: string, at: number} | null} */
let pending = null;

/** @param {{id: string, relay: string}} pointer */
export function requestJoinOnOpen(pointer, now = Date.now()) {
  const key = flatChannelKey(pointer);
  pending = key ? { key, at: now } : null;
}

/**
 * True once, for the channel it was asked for, and only shortly after.
 * @param {{id: string, relay: string}} pointer
 */
export function takeJoinOnOpen(pointer, now = Date.now()) {
  if (!pending || pending.key !== flatChannelKey(pointer)) return false;
  const fresh = now - pending.at < MAX_AGE_MS;
  pending = null;
  return fresh;
}
