// Relay reads for a host's content sections — see host-content.js for why
// these bypass the EventStore.
import { defaultIfEmpty, lastValueFrom, map, scan, throttleTime, toArray } from 'rxjs';
import { timedPool } from '$lib/loaders/base.js';
import { eventStore } from '$lib/stores/nostr-infrastructure.svelte.js';
import {
  HOST_SECTIONS,
  hostSectionOf,
  prepareHostEvents,
  sectionsWithContent
} from './host-content.js';

/** The store's gate (signature + operator block list), without storing. */
const verified = new WeakSet();
const verify = (/** @type {any} */ event) => {
  if (!verified.has(event) && eventStore.verifyEvent?.(event) === true) verified.add(event);
  return verified.has(event);
};

// Last known answer per relay, so the rail does not grow rows seconds after
// it was drawn (the probe ends with the relay request, not with its events).
const storageKey = (/** @type {string} */ relay) => `hostSections:${relay}`;
/** @param {string} relay @returns {import('./host-content.js').HostSection[]} */
function remembered(relay) {
  try {
    const ids = JSON.parse(localStorage.getItem(storageKey(relay)) ?? '[]');
    return Array.isArray(ids) ? ids.map(hostSectionOf).filter((id) => id !== null) : [];
  } catch {
    return [];
  }
}

/**
 * The section's list, re-emitted as the relay sends events (never held back
 * until the request ends); completes with the request.
 * @param {string} relay
 * @param {import('./host-content.js').HostSection} section
 * @returns {import('rxjs').Observable<any[]>}
 */
export function hostSection$(relay, section) {
  const { kinds, limit } = HOST_SECTIONS[section];
  return timedPool([relay], [{ kinds: [...kinds], limit }]).pipe(
    scan((all, event) => [...all, event], /** @type {any[]} */ ([])),
    throttleTime(200, undefined, { leading: true, trailing: true }),
    map((all) => prepareHostEvents(all, section, verify)),
    // a relay with nothing must still answer, or the list waits forever
    defaultIfEmpty(/** @type {any[]} */ ([]))
  );
}

// CommunityContentView reads its items through `eventStore.model(model, key)`.
// These take the relay as the key and ignore the store, so the forum and
// article views of a community can show a host's list unchanged.
/** @param {string} relay */
export const hostThreadsModel = (relay) => () => hostSection$(relay, 'threads');
/** @param {string} relay */
export const hostArticlesModel = (relay) => () => hostSection$(relay, 'articles');

/** @type {Map<string, Promise<import('./host-content.js').HostSection[]>>} */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a request memo, never read reactively
const probes = new Map();

/**
 * Which sections this host has anything for: one small request per relay and
 * page session (the sidebar and the directory page ask together).
 * shortcut: a calendar whose 10 newest events are all channel meetings is not
 * offered; raise the limit if a host ever mixes both heavily.
 * @param {string} relay
 */
function probeHostSections(relay) {
  let probe = probes.get(relay);
  if (!probe) {
    probe = lastValueFrom(
      timedPool(
        [relay],
        [
          { kinds: [...HOST_SECTIONS.threads.kinds], limit: 1 },
          { kinds: [...HOST_SECTIONS.articles.kinds], limit: 1 },
          { kinds: [...HOST_SECTIONS.calendar.kinds], limit: 10 }
        ]
      ).pipe(toArray())
    ).then((events) => {
      const found = sectionsWithContent(events, verify);
      // "Nothing" may be a relay that did not answer: ask again next time.
      if (found.length === 0) probes.delete(relay);
      else {
        try {
          localStorage.setItem(storageKey(relay), JSON.stringify(found));
        } catch {
          // private window: the rows simply arrive with the probe
        }
      }
      return found;
    });
    probes.set(relay, probe);
  }
  return probe;
}

/**
 * @param {() => string | null} getRelay
 * @returns {() => import('./host-content.js').HostSection[]}
 */
export function useHostSections(getRelay) {
  let sections = $state.raw(/** @type {import('./host-content.js').HostSection[]} */ ([]));
  $effect(() => {
    const relay = getRelay();
    sections = relay ? remembered(relay) : [];
    if (!relay) return;
    let live = true;
    probeHostSections(relay).then((found) => {
      // An empty answer may be a relay that did not reply: keep what we knew.
      if (live && found.length > 0) sections = found;
    });
    return () => {
      live = false;
    };
  });
  return () => sections;
}
