// Reactive stand-ins for the services the notification sound reads.
let known = $state.raw(/** @type {any[]} */ ([]));
let channels = $state.raw(/** @type {any[]} */ ([]));
let counts = $state.raw({ dm: 0, inbox: 0 });
let latest = $state(0);

export const getKnown = () => known;
export const getChannels = () => channels;
/** Newest incoming channel message, read or not. */
export const getLatest = () => Math.max(latest, ...channels.map((c) => c.at));
/** @param {number} value */
export const setLatest = (value) => (latest = value);
export const getDmCount = () => counts.dm;
export const getInboxCount = () => counts.inbox;
/** @param {any[]} value */
export const setKnown = (value) => (known = value);
/** @param {any[]} value */
export const setChannels = (value) => (channels = value);
/** @param {{dm: number, inbox: number}} value */
export const setCounts = (value) => (counts = value);
export function reset() {
  known = [];
  channels = [];
  latest = 0;
  counts = { dm: 0, inbox: 0 };
}
