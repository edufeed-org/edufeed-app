// What a NIP-29 host stores BESIDE its channels: threads, articles and
// calendar events that sit on the relay as a whole (Flotilla's "space"
// sections), most of them without any group tag.
//
// These are read straight from the relay and never enter the shared
// EventStore: the store feeds /calendar, /discover and the IDB cache, and a
// foreign relay's calendar would show up on all of them. So everything the
// store normally does for us (kind check, signature + blocked-author gate,
// dedupe, newest version of an address) happens here.
import { isChannelMeeting } from '$lib/helpers/calendar-timing.js';

/** Display order. `limit` is what one section view asks the relay for. */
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

/** @param {any} event */
const addressOf = (event) =>
  event.kind >= 30000 && event.kind < 40000
    ? `${event.kind}:${event.pubkey}:${event.tags?.find((/** @type {string[]} */ t) => t[0] === 'd')?.[1] ?? ''}`
    : event.id;

/**
 * The events of one section as the relay sent them, made safe to list.
 * Channel meetings stay with their channel (its MeetingCard).
 *
 * @param {any[]} events
 * @param {HostSection} section
 * @param {(event: any) => boolean} verify signature + blocked-author gate
 * @returns {any[]} newest first
 */
export function prepareHostEvents(events, section, verify) {
  const kinds = /** @type {readonly number[]} */ (HOST_SECTIONS[section].kinds);
  /** @type {Map<string, any>} */
  const newest = new Map();
  for (const event of events) {
    if (!event || !kinds.includes(event.kind) || isChannelMeeting(event)) continue;
    const key = addressOf(event);
    const held = newest.get(key);
    if (held && held.created_at >= event.created_at) continue;
    if (!verify(event)) continue;
    newest.set(key, event);
  }
  return [...newest.values()].sort((a, b) => b.created_at - a.created_at);
}

/**
 * Which sections a probe answer has anything for.
 * @param {any[]} events
 * @param {(event: any) => boolean} verify
 * @returns {HostSection[]}
 */
export function sectionsWithContent(events, verify) {
  return /** @type {HostSection[]} */ (Object.keys(HOST_SECTIONS)).filter(
    (section) => prepareHostEvents(events, section, verify).length > 0
  );
}

/**
 * @param {string} relay
 * @param {HostSection} section
 */
export function hostSectionHref(relay, section) {
  return `/relays/${encodeURIComponent(relay)}?section=${section}`;
}
