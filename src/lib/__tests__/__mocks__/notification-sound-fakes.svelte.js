// Reactive stand-ins for the services the notification sound reads.
let known = $state.raw(/** @type {any[]} */ ([]));
let channels = $state.raw(/** @type {any[]} */ ([]));
let counts = $state.raw({ dm: 0, inbox: 0 });

export const getKnown = () => known;
export const getChannels = () => channels;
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
  counts = { dm: 0, inbox: 0 };
}
