// "Open the join lobby when this channel's chat appears": set by the guest
// link page when it sends a member on to the channel (CallLanding), taken
// once by the channel chat (GroupChat). A plain one-shot, not a URL param:
// nothing to strip from the address, and the /c layout's hidden twin copies
// of the chat cannot each act on it.

const MAX_AGE_MS = 30_000;
/** @type {{key: string, at: number} | null} */
let pending = null;

/** @param {{id: string, relay: string}} pointer */
const keyOf = (pointer) => `${pointer.relay}'${pointer.id}`;

/** @param {{id: string, relay: string}} pointer */
export function requestJoinOnOpen(pointer, now = Date.now()) {
  pending = { key: keyOf(pointer), at: now };
}

/**
 * True once, for the channel it was asked for, and only shortly after.
 * @param {{id: string, relay: string}} pointer
 */
export function takeJoinOnOpen(pointer, now = Date.now()) {
  if (!pending || pending.key !== keyOf(pointer)) return false;
  const fresh = now - pending.at < MAX_AGE_MS;
  pending = null;
  return fresh;
}
