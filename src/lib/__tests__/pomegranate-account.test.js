// @ts-nocheck
/** @vitest-environment jsdom */
import { describe, it, expect, vi } from 'vitest';
import { nip19, generateSecretKey } from 'nostr-tools';
import * as nip49 from 'nostr-tools/nip49';

const mockBunker = vi.hoisted(() => ({ registerBunkerAccount: vi.fn() }));
vi.mock('$lib/helpers/bunker-connection.js', () => mockBunker);

import { activatePomegranateAccount, parseSecretKey } from '$lib/helpers/pomegranate-account.js';

function fakeManager(accounts) {
  return {
    accounts,
    active: null,
    getAccountForPubkey: (pk) => accounts.find((a) => a.pubkey === pk),
    addAccount(a) {
      accounts.push(a);
    },
    setActive(a) {
      this.active = a;
    },
    removeAccount(id) {
      accounts.splice(
        accounts.findIndex((a) => a.id === id),
        1
      );
    },
    toJSON: () => accounts.map((a) => ({ id: a.id, type: a.type, metadata: a.metadata }))
  };
}

describe('activatePomegranateAccount', () => {
  const opts = { central: 'https://central.test', bunkerUrl: 'bunker://x' };

  it('swaps a local-key account for the bunker account when the key was moved', () => {
    const manager = fakeManager([
      { id: 'local', type: 'nsec', pubkey: 'pk', metadata: { name: 'Ada' } }
    ]);
    const account = activatePomegranateAccount(manager, 'pk', {}, { ...opts, replaceLocal: true });
    expect(manager.accounts.map((a) => a.type)).toEqual(['nostr-connect']);
    expect(manager.active).toBe(account);
    expect(account.metadata).toEqual({
      name: 'Ada',
      pomegranateCentral: 'https://central.test',
      pomegranateBunker: 'bunker://x'
    });
    expect(JSON.parse(localStorage.getItem('accounts'))[0].metadata.pomegranateBunker).toBe(
      'bunker://x'
    );
  });

  it('leaves a local-key account alone on an ordinary login', () => {
    const local = { id: 'local', type: 'nsec', pubkey: 'pk' };
    const manager = fakeManager([local]);
    mockBunker.registerBunkerAccount.mockReturnValue({ account: local });
    activatePomegranateAccount(manager, 'pk', {}, opts);
    expect(manager.accounts).toEqual([local]);
  });
});

describe('parseSecretKey', () => {
  const key = generateSecretKey();

  it('reads an nsec and a password-protected ncryptsec', () => {
    expect(parseSecretKey(` ${nip19.nsecEncode(key)}\n`)).toEqual(key);
    expect(parseSecretKey(nip49.encrypt(key, 'pw', 1), 'pw')).toEqual(key);
  });

  it('rejects everything else', () => {
    expect(parseSecretKey('hello')).toBeNull();
    expect(parseSecretKey(nip19.npubEncode('a'.repeat(64)))).toBeNull();
    expect(parseSecretKey(nip49.encrypt(key, 'pw', 1), 'wrong')).toBeNull();
  });
});
