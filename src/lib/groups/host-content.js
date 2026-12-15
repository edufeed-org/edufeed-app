// What a NIP-29 host stores BESIDE its channels: threads, articles and
// calendar events that sit on the relay as a whole (Flotilla's "space"
// sections), most of them without any group tag.
//
// They go through the shared EventStore like all other content (laoc,
// 2026-12-15: a host you visited may show on your own calendar). A section's
// list is what the store holds of its kinds that was SEEN ON this relay.
import { getSeenRelays } from 'applesauce-core/helpers';
import { isChannelMeeting } from '$lib/helpers/calendar-timing.js';

/**
 * Display order. `limit` is what one section view asks the relay for.
 * shortcut: no paging, a host with more than `limit` items shows its newest
 * ones only; add a timeline feed when a host's older content is asked for.
 */
export const HOST_SECTIONS = /** @type {const} */ ({
  threads: { kinds: [11], limit: 50 },
  articles: { kinds: [30023], limit: 50 },
  calendar: { kinds: [31922, 31923], limit: 100 }
});

/** @typedef {keyof typeof HOST_SECTIONS} HostSection */

/**
 * A section id from untrusted input (a query parameter), or null.
 * @param {unknown} value
 * @returns {HostSection | null}
 */
export function hostSectionOf(value) {
  return typeof value === 'string' && Object.hasOwn(HOST_SECTIONS, value)
    ? /** @type {HostSection} */ (value)
    : null;
}

/**
 * The events of one section that this host sent. Channel meetings stay with
 * their channel (its MeetingCard).
 *
 * @param {any[]} events
 * @param {HostSection} section
 * @param {string} host the relay, as `normalizeURL` writes it
 * @returns {any[]}
 */
export function hostEvents(events, section, host) {
  const kinds = /** @type {readonly number[]} */ (HOST_SECTIONS[section].kinds);
  return events.filter(
    (event) =>
      kinds.includes(event.kind) && !isChannelMeeting(event) && getSeenRelays(event)?.has(host)
  );
}

/**
 * Which sections a probe answer has anything for.
 * @param {any[]} events
 * @param {string} host
 * @returns {HostSection[]}
 */
export function sectionsWithContent(events, host) {
  return /** @type {HostSection[]} */ (Object.keys(HOST_SECTIONS)).filter(
    (section) => hostEvents(events, section, host).length > 0
  );
}

/**
 * @param {string} relay
 * @param {HostSection} section
 */
export function hostSectionHref(relay, section) {
  return `/relays/${encodeURIComponent(relay)}?section=${section}`;
}
