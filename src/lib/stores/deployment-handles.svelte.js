/**
 * Who holds a NIP-05 handle on one of the deployment's own domains
 * (`blossom.eligibleDomains`, e.g. edufeed.org). Their pictures are never
 * blurred as a stranger's (laoc, 2026-12-12). Read from each domain's full
 * `/.well-known/nostr.json` map, once per page load: the domain says who its
 * members are, a profile's own nip05 claim is not consulted.
 */
import { runtimeConfig } from '$lib/stores/config.svelte.js';

/** @type {Set<string>} */
let holders = $state.raw(new Set());
let asked = false;

function load() {
  const domains = runtimeConfig.blossom?.eligibleDomains ?? [];
  // Before /api/config arrives the list is empty: ask again on a later read.
  if (asked || domains.length === 0 || typeof fetch !== 'function') return;
  asked = true;
  for (const domain of domains) {
    fetch(`https://${domain}/.well-known/nostr.json`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        const pubkeys = Object.values(body?.names ?? {}).filter((pk) => typeof pk === 'string');
        if (pubkeys.length === 0) return;
        holders = new Set([...holders, ...pubkeys.map((pk) => pk.toLowerCase())]);
      })
      .catch(() => {
        /* directory unreachable: its members stay blurred like anyone else */
      });
  }
}

/**
 * Reactive: false until the directories answered.
 * @param {string | null | undefined} pubkey
 * @returns {boolean}
 */
export function hasDeploymentHandle(pubkey) {
  load();
  return !!pubkey && holders.has(pubkey);
}

/** Test helper. */
export function _resetDeploymentHandles() {
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced whole, never mutated
  holders = new Set();
  asked = false;
}
