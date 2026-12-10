// The "this account is a call guest" flag, without guest-account.js's
// imports (key generation, publishing): the root layout reads it on every
// page, so it must not pull those into the first-visit graph.

/** @param {string} pk */
export const GUEST_FLAG = (pk) => `call-guest:${pk}`;

/** @param {string} pubkey */
export function isCallGuest(pubkey) {
  try {
    return !!pubkey && localStorage.getItem(GUEST_FLAG(pubkey)) === '1';
  } catch {
    return false;
  }
}
