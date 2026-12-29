// Loading a host's content sections into the store and reading them back.
import {
  combineLatest,
  endWith,
  filter,
  ignoreElements,
  lastValueFrom,
  map,
  startWith,
  tap,
  toArray
} from 'rxjs';
import { normalizeURL } from 'applesauce-core/helpers';
import { TimelineModel } from 'applesauce-core/models';
import { fetchEvents } from '$lib/loaders/base.js';
import { eventStore } from '$lib/stores/nostr-infrastructure.svelte.js';
import { HOST_SECTIONS, hostEvents, hostSectionOf, sectionsWithContent } from './host-content.js';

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

// An emptied relay answers its probe with nothing, which reads like "did not
// reply" and keeps the remembered rows; the section's own empty page is the
// proof that the row can go.
/** @param {string} relay @param {import('./host-content.js').HostSection} section */
function forget(relay, section) {
  const rest = remembered(relay).filter((id) => id !== section);
  try {
    localStorage.setItem(storageKey(relay), JSON.stringify(rest));
  } catch {
    // private window: nothing was remembered either
  }
}

/**
 * The section's list: asks the relay once and follows the store. Says nothing
 * while the list is empty and the relay has not answered, so a view can tell
 * "loading" from "nothing here".
 * @param {string} relay
 * @param {import('./host-content.js').HostSection} section
 * @returns {import('rxjs').Observable<any[]>}
 */
export function hostSection$(relay, section) {
  const { kinds, limit } = HOST_SECTIONS[section];
  const host = normalizeURL(relay);
  const done$ = fetchEvents([relay], { kinds: [...kinds], limit }).pipe(
    ignoreElements(),
    endWith(true),
    startWith(false)
  );
  // `done` also re-reads the list: an event the store already had gains this
  // relay as a source without the timeline saying so.
  return combineLatest([eventStore.model(TimelineModel, { kinds: [...kinds] }), done$]).pipe(
    map(([events, done]) => ({ list: hostEvents(events, section, host), done })),
    filter(({ list, done }) => list.length > 0 || done),
    tap(({ list }) => list.length === 0 && forget(relay, section)),
    map(({ list }) => list)
  );
}

/**
 * The section's next page: what the relay holds from before `before`
 * (a `created_at`). The events show up through `hostSection$`; the answer
 * says how far back they reach, and an empty one that there is no more.
 * @param {string} relay
 * @param {import('./host-content.js').HostSection} section
 * @param {number} before
 * @returns {Promise<any[]>}
 */
export function loadOlderHostEvents(relay, section, before) {
  const { kinds, limit } = HOST_SECTIONS[section];
  return lastValueFrom(
    fetchEvents([relay], { kinds: [...kinds], limit, until: before - 1 }).pipe(toArray())
  );
}

// CommunityContentView reads its items through `eventStore.model(model, key)`.
// These take the relay as the key, so the forum and article views of a
// community can show a host's list unchanged.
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
      fetchEvents(
        [relay],
        [
          { kinds: [...HOST_SECTIONS.threads.kinds], limit: 1 },
          { kinds: [...HOST_SECTIONS.articles.kinds], limit: 1 },
          { kinds: [...HOST_SECTIONS.calendar.kinds], limit: 10 }
        ]
      ).pipe(toArray())
    ).then((events) => {
      const found = sectionsWithContent(events, normalizeURL(relay));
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
