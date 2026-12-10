/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { selectRelaysForUsers } from '$lib/helpers/inbox-relay-selection.js';

const noLiveness = { filter: (/** @type {string[]} */ r) => r };

describe('selectRelaysForUsers', () => {
  it('keeps at most two relays per person', () => {
    const relays = selectRelaysForUsers(
      [{ pubkey: 'a', relays: ['wss://1/', 'wss://2/', 'wss://3/'] }],
      { liveness: noLiveness }
    );
    expect(relays).toHaveLength(2);
  });

  it('skips a parked relay instead of spending a slot on it', () => {
    const liveness = {
      filter: (/** @type {string[]} */ r) => r.filter((u) => u !== 'wss://dead/')
    };
    const relays = selectRelaysForUsers(
      [{ pubkey: 'a', relays: ['wss://dead/', 'wss://2/', 'wss://3/'] }],
      { liveness }
    );
    expect(relays.sort()).toEqual(['wss://2/', 'wss://3/']);
  });

  it('keeps the relays of a person whose relays are all parked', () => {
    const relays = selectRelaysForUsers([{ pubkey: 'a', relays: ['wss://dead/'] }], {
      liveness: { filter: () => [] }
    });
    expect(relays).toEqual(['wss://dead/']);
  });

  it('prefers a relay two people share and respects the overall cap', () => {
    const users = [
      { pubkey: 'a', relays: ['wss://a/', 'wss://shared/'] },
      { pubkey: 'b', relays: ['wss://b/', 'wss://shared/'] }
    ];
    expect(selectRelaysForUsers(users, { liveness: noLiveness, max: 1 })).toEqual([
      'wss://shared/'
    ]);
  });

  it('returns nothing for nobody', () => {
    expect(selectRelaysForUsers([], { liveness: noLiveness })).toEqual([]);
  });
});
