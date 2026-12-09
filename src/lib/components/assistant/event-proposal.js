/**
 * What the two buttons under a `propose_event` answer do. Termi publishes nothing: both hand an
 * unsigned calendar draft to the form the person would have filled in by hand.
 */
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { nip19 } from 'nostr-tools';
import { modalStore } from '$lib/stores/modal.svelte.js';
import { termiLauncher } from '$lib/stores/termi-launcher.svelte.js';
import { pendingMeeting } from '$lib/stores/pending-meeting.svelte.js';
import { getCurrentTimezone, wallClockToTimestamp } from '$lib/helpers/calendar.js';

/** The day after `day` (YYYY-MM-DD). @param {string} day */
const nextDay = (day) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);

/**
 * The proposal as an unsigned NIP-52 draft (no `d`, `h` or `client`: those belong to the form).
 * @param {import('$lib/termi/tool-registry.js').ProposedEvent} event
 * @param {string} [tz] the zone the wall-clock times are in
 * @returns {import('$lib/helpers/forms/calendar-output.js').CalendarDraft}
 */
export function eventDraft(event, tz = getCurrentTimezone()) {
  const [startDay, startTime] = event.start.split('T');
  const [endDay, endTime] = (event.end ?? '').split('T');
  /** @type {string[][]} */
  const tags = [['title', event.title]];
  if (startTime) {
    tags.push(['start', String(wallClockToTimestamp(startDay, startTime, tz))], ['start_tzid', tz]);
    if (endTime) tags.push(['end', String(wallClockToTimestamp(endDay, endTime, tz))]);
  } else {
    tags.push(['start', startDay]);
    // NIP-52: the end of an all-day event is exclusive
    if (endDay && endDay > startDay) tags.push(['end', nextDay(endDay)]);
  }
  if (event.location) tags.push(['location', event.location]);
  return { kind: startTime ? 31923 : 31922, content: event.description ?? '', tags };
}

/** "Termin anlegen": the calendar form, filled in. @param {import('$lib/termi/tool-registry.js').ProposedEvent} event */
export function openEventForm(event) {
  modalStore.openModal('calendarEvent', {
    mode: 'create',
    prefillDraft: eventDraft(event),
    ...(event.community ? { communityPubkey: event.community } : {})
  });
}

/**
 * "Als Call im Kanal planen": the draft waits while the person picks a channel of the community;
 * the channel offers it as "Hier planen" (GroupChat), which opens the meeting form filled in.
 * @param {import('$lib/termi/tool-registry.js').ProposedEvent} event
 */
export function planCallInChannel(event) {
  if (!event.community) return;
  pendingMeeting.draft = eventDraft(event);
  pendingMeeting.title = event.title;
  // the window would cover the channel on a phone and in the full view
  termiLauncher.open = false;
  // eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved path plus a query string
  goto(`${resolve(/** @type {any} */ (`/c/${nip19.npubEncode(event.community)}`))}?view=channels`);
}
