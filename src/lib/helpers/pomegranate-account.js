import { nip19 } from 'nostr-tools';
import * as nip49 from 'nostr-tools/nip49';
import { NostrConnectAccount } from 'applesauce-accounts/accounts';
import { registerBunkerAccount } from '$lib/helpers/bunker-connection.js';

/**
 * Register the bunker account of a Pomegranate login and tag it with its
 * central server and signing address.
 *
 * `replaceLocal` is for a key the person just moved to the operators: a
 * local-key account for the same pubkey is swapped for the bunker account, so
 * the key no longer sits in this browser.
 *
 * @param {any} manager
 * @param {string} pubkey
 * @param {any} signer
 * @param {{ central: string, bunkerUrl: string, replaceLocal?: boolean }} opts
 */
export function activatePomegranateAccount(manager, pubkey, signer, opts) {
  const local = opts.replaceLocal ? manager.getAccountForPubkey(pubkey) : undefined;
  let account;
  if (local?.type === 'nsec') {
    account = new NostrConnectAccount(pubkey, signer);
    // add before removing: the pubkey never leaves accounts$, so the
    // account-removal watchers don't wipe this person's local data
    manager.addAccount(account);
    manager.setActive(account);
    manager.removeAccount(local.id);
  } else {
    ({ account } = registerBunkerAccount(manager, pubkey, signer));
  }
  account.metadata = {
    ...(local?.metadata || {}),
    ...(account.metadata || {}),
    pomegranateCentral: opts.central,
    pomegranateBunker: opts.bunkerUrl
  };
  // manager.accounts$ only emits on account add/remove, not on metadata
  // mutation, so the localStorage persistence never fires for this change —
  // save manually or the tag (and the badge/export UI that reads it) is lost
  // on reload.
  try {
    localStorage.setItem('accounts', JSON.stringify(manager.toJSON()));
  } catch (err) {
    console.warn('Failed to persist account metadata:', err);
  }
  return account;
}

/**
 * Decode a pasted secret key: `nsec1…`, or `ncryptsec1…` with its password.
 * @param {string} input
 * @param {string} [password]
 * @returns {Uint8Array | null} null when the input is not a usable key
 */
export function parseSecretKey(input, password = '') {
  const token = input.trim();
  try {
    if (token.startsWith('ncryptsec1')) return nip49.decrypt(token, password);
    const decoded = nip19.decode(token);
    return decoded.type === 'nsec' ? decoded.data : null;
  } catch {
    return null;
  }
}

/** The service answers without a human, so a connect that takes longer than this has failed. */
export const POMEGRANATE_CONNECT_TIMEOUT = 60_000;
