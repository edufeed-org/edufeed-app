// Scheduling a meeting in a NIP-29 channel: the "Termin planen" dialog's
// submit path (CalendarEventModal in group-meeting mode).
//
// The meeting (kind 31923, one `["h", groupId]`) goes to the channel's group
// relay ONLY — never the outbox model or the calendar relays: a private
// channel's meeting must not leave its relay. A guest link is a call pass
// minted next to it (createMeetingLink); its code lives only in the link and
// in the self-encrypted pass content, never in the event and never in a DM to
// a channel member.
//
// Plain module (no runes): called from the modal and tested in node.
import { nip19 } from 'nostr-tools';
import { publishToGroupRelay } from './group-management.js';
import { buildGroupMessageTemplate } from './groups.js';
import { createMeetingLink } from './call-passes.js';
import { enableGroupCalls } from './enable-group-calls.js';
import {
  MEETING_KIND,
  MEETING_DEFAULT_DURATION_S,
  buildMeetingTags,
  meetingCoordinate,
  canHaveGuestLink
} from './meetings.js';
import { sendWrappedDm } from '$lib/services/wrapped-dm.js';
import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
import { formatTimestamp, formatTimeOfDay, formatTimeZoneName } from '$lib/helpers/dates.js';
import { isValidTimeZone } from '$lib/helpers/calendar.js';
import * as m from '$lib/paraglide/messages';

const HEX_PUBKEY_RE = /^[0-9a-f]{64}$/;

/**
 * `callsEnabled`: the channel's 39000 carries `livekit`. `canEnableCalls`: the
 * organiser is an admin and the relay can host calls, so guests are possible
 * once calls are switched on — which scheduling with guests then does.
 * @typedef {{pointer: {id: string, relay: string}, channelName: string,
 *   channelUrl: string, memberPubkeys?: string[], passesSupported?: boolean,
 *   callsEnabled?: boolean, canEnableCalls?: boolean, openChannel?: boolean}} GroupMeeting
 * `openChannel`: readable by anyone and listed — only then may the meeting
 * also get a public calendar entry (public-meeting.js).
 */

/** @param {string[][]} tags @param {string} name */
function tagNumber(tags, name) {
  const n = Number(tags.find((t) => t[0] === name)?.[1]);
  return Number.isFinite(n) ? n : null;
}

/**
 * Sign and publish the meeting to the group relay, then (when guests are
 * allowed and the relay's 60-day pass limit permits) mint its guest link.
 * A channel without calls gets them switched on first when the organiser
 * may (issue d0ab04d0: a community's General channel starts without calls,
 * and the relay only mints passes for AV groups). A failed guest link — or
 * a failed switch — never undoes the meeting; a rejected meeting throws.
 *
 * @param {{relayConn: any, formData: import('../types/calendar.js').EventFormData,
 *   groupMeeting: GroupMeeting, user: {pubkey: string, signer: any}, origin: string,
 *   allowGuests: boolean, listed?: boolean, announce?: boolean, nowS?: number}} p
 *   `announce`: also post a chat message naming the meeting (announceMeeting).
 * @returns {Promise<{event: any, start: number, end: number, guestUrl: string | null,
 *   guestStatus: 'off' | 'created' | 'too_far' | 'failed',
 *   announceStatus: 'off' | 'sent' | 'failed'}>}
 */
export async function scheduleGroupMeeting({
  relayConn,
  formData,
  groupMeeting,
  user,
  origin,
  allowGuests,
  listed = false,
  announce = false,
  nowS = Math.floor(Date.now() / 1000)
}) {
  const { pointer, channelUrl } = groupMeeting;
  const dTag = `meeting-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
  const tags = buildMeetingTags(
    { ...formData, eventType: 'time', isAllDay: false },
    { groupId: pointer.id, dTag, channelUrl, listed }
  );
  const template = {
    kind: MEETING_KIND,
    content: formData.summary?.trim() || '',
    created_at: nowS,
    tags
  };
  const event = await publishToGroupRelay(relayConn, template, user);
  eventStore.add(event);

  const start = /** @type {number} */ (tagNumber(tags, 'start'));
  const end = tagNumber(tags, 'end') ?? start + MEETING_DEFAULT_DURATION_S;

  /** @type {'off' | 'created' | 'too_far' | 'failed'} */
  let guestStatus = 'off';
  let guestUrl = null;
  if (allowGuests) {
    if (!canHaveGuestLink({ end }, nowS)) {
      guestStatus = 'too_far';
    } else {
      try {
        if (groupMeeting.callsEnabled === false && groupMeeting.canEnableCalls) {
          await enableGroupCalls(pointer, user);
        }
        const link = await createMeetingLink(relayConn, pointer, user, origin, {
          start,
          end,
          coordinate: meetingCoordinate(event),
          title: formData.title.trim()
        });
        // Into the local store too: the meeting card finds its guest link
        // there at once instead of racing the relay with its own listing.
        eventStore.add(link.event);
        guestUrl = link.url;
        guestStatus = 'created';
      } catch (err) {
        console.warn('meeting: guest link failed', err);
        guestStatus = 'failed';
      }
    }
  }
  /** @type {'off' | 'sent' | 'failed'} */
  let announceStatus = 'off';
  if (announce) {
    try {
      const note = await publishToGroupRelay(
        relayConn,
        meetingAnnouncementTemplate({
          event,
          groupId: pointer.id,
          relay: pointer.relay,
          title: formData.title.trim(),
          start,
          timeZone: formData.startTimezone
        }),
        user
      );
      eventStore.add(note);
      announceStatus = 'sent';
    } catch (err) {
      console.warn('meeting: announcement failed', err);
      announceStatus = 'failed';
    }
  }
  return { event, start, end, guestUrl, guestStatus, announceStatus };
}

/**
 * The chat message (kind 9) announcing a meeting: one readable line — title,
 * date and time in the meeting's zone — then the meeting's address, and an
 * `a` tag naming it. Other NIP-29 clients show the line in the channel; this
 * app hides the message behind the meeting's card
 * (withoutMeetingAnnouncements) and deletes it with the meeting.
 *
 * @param {{event: any, groupId: string, relay: string, title: string, start: number,
 *   timeZone?: string}} p
 */
export function meetingAnnouncementTemplate({ event, groupId, relay, title, start, timeZone }) {
  const zone = isValidTimeZone(timeZone) ? timeZone : undefined;
  const text = m.meeting_announce_chat({
    title,
    date: formatTimestamp(start, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: zone
    }),
    time: formatTimeOfDay(start, zone),
    zone: formatTimeZoneName(start, zone)
  });
  const identifier = event.tags?.find((/** @type {string[]} */ t) => t[0] === 'd')?.[1] || '';
  const naddr = nip19.naddrEncode({
    kind: MEETING_KIND,
    pubkey: event.pubkey,
    identifier,
    relays: [relay]
  });
  const template = buildGroupMessageTemplate(groupId, `${text}\nnostr:${naddr}`);
  template.tags.push(['a', meetingCoordinate(event), relay]);
  return template;
}

/**
 * The invitation DM: title, DD.MM.YYYY, HH:MM with the time-zone name, the channel and its link —
 * plus the guest link when one is given (only for invitees off the roster).
 * Printed in `timeZone` (the meeting's start_tzid) — the text is static, so
 * the sender's own zone would mean nothing to the reader; an invalid or
 * missing zone falls back to the sender's.
 * @param {{title: string, start: number, channelName: string, channelUrl: string,
 *   guestUrl?: string | null, timeZone?: string}} p
 */
export function meetingInviteText({ title, start, channelName, channelUrl, guestUrl, timeZone }) {
  const zone = isValidTimeZone(timeZone) ? timeZone : undefined;
  const text = m.meeting_invite_dm({
    title,
    date: formatTimestamp(start, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: zone
    }),
    time: formatTimeOfDay(start, zone),
    zone: formatTimeZoneName(start, zone),
    channel: channelName,
    channelUrl
  });
  return guestUrl ? `${text}\n${m.meeting_invite_dm_guest({ guestUrl })}` : text;
}

/**
 * NIP-17 invitations to every NIP-52 participant with a pubkey (name-only
 * participants have no address), once each, never to the organiser. The
 * guest link goes only to invitees not on the channel roster; with no roster
 * known, to everyone. Per-invitee failures are collected, never thrown.
 *
 * @param {{participants?: Array<{pubkey?: string, name?: string}>, self: string,
 *   memberPubkeys?: string[] | null, guestUrl?: string | null, title: string,
 *   start: number, channelName: string, channelUrl: string, timeZone?: string}} p
 * @returns {Promise<{sent: number, failed: string[]}>}
 */
export async function sendMeetingInvites({
  participants,
  self,
  memberPubkeys,
  guestUrl,
  title,
  start,
  channelName,
  channelUrl,
  timeZone
}) {
  const roster = Array.isArray(memberPubkeys) ? new Set(memberPubkeys) : null;
  /** @type {string[]} */
  const recipients = [];
  for (const p of participants || []) {
    const pk = p?.pubkey;
    if (typeof pk === 'string' && HEX_PUBKEY_RE.test(pk) && pk !== self && !recipients.includes(pk))
      recipients.push(pk);
  }
  const results = await Promise.allSettled(
    recipients.map((pubkey) =>
      sendWrappedDm(
        pubkey,
        meetingInviteText({
          title,
          start,
          channelName,
          channelUrl,
          timeZone,
          guestUrl: roster && roster.has(pubkey) ? null : guestUrl
        })
      )
    )
  );
  const failed = recipients.filter((_, i) => results[i].status === 'rejected');
  return { sent: recipients.length - failed.length, failed };
}
