/**
 * Which relays reach a set of people: applesauce's `selectOptimalRelays`
 * (fewest relays that cover everyone, a relay shared by several people first)
 * over each person's relays without the ones this device has parked as
 * unreachable. A person whose relays are all parked keeps them.
 */
import { selectOptimalRelays } from 'applesauce-core/helpers/relay-selection';
import { relayLiveness, skipParkedRelays } from '$lib/stores/relay-liveness.js';

/**
 * @param {{ pubkey: string, relays: string[] }[]} users
 * @param {{ perUser?: number, max?: number, liveness?: any }} [opts]
 * @returns {string[]}
 */
export function selectRelaysForUsers(users, opts = {}) {
  const { perUser = 2, max = perUser * users.length, liveness = relayLiveness } = opts;
  const live = users.map((u) => ({
    pubkey: u.pubkey,
    relays: skipParkedRelays(liveness, u.relays)
  }));
  const picked = selectOptimalRelays(live, { maxConnections: max, maxRelaysPerUser: perUser });
  return [...new Set(picked.flatMap((u) => u.relays ?? []))];
}
