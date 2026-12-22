---
name: nip29-groups
description: NIP-29 groups in edufeed — the groups relay (GROUPS_RELAYS, publishToGroupRelay, group creation rules, NIP-42), channels as subgroups, live audio/video (LiveKit tokens, kind 39004), call passes and guest links (kind 9025), quick calls from DMs, scheduled channel meetings (kind 31923 with an h tag) and their public copies. Use for work on src/lib/groups/, components/groups/, channel chat, calls or meetings.
---

# NIP-29 groups

Full guide: `docs/guides/publishing-to-nip29-groups.md`. Our extensions of
NIP-29: `docs/protocol/nip29-call-passes.md`, `docs/protocol/nip29-ephemeral-groups.md`.
How Communikey communities map onto groups: `communikey` skill and
`docs/protocol/communikey-groups.md`.

## The groups relay

`GROUPS_RELAYS` (env), read via `getGroupsRelays()` in `relay-helper.js` (`runtimeConfig.appRelays.groups`, no user-override/NIP-65 union — `publishToGroupRelay` writes to that relay only). Default `wss://groups.edufeed.org`, a pyramid-based relay with two behaviors stock relays lack: only whitelisted accounts may create a group (rejection "restricted: only members of this relay can create a group" — surfaced as the friendly `community_groups_relay_membership_required` i18n key via `isRelayMembershipRequired()` in `group-management.js`), and moderation events (9000-9009) older than 60s are rejected ("too old") — `publishToGroupRelay` re-stamps `created_at` and retries once to cover slow NIP-46 bunker approvals.

## Live audio and video

Live audio/video follows the NIP-29 AV spec, not NIP-53: a bare `["livekit"]` tag on the group's kind 39000 marks an AV channel (restated on every 9002 — pyramid drops it from an edit that omits it), the client GETs `https://<relay>/.well-known/nip29/livekit/<group-id>` with a NIP-98 header for a LiveKit token (relay probe: 204 on `/.well-known/nip29/livekit`), and the relay publishes kind 39004 with the live participants. All of it lives in `src/lib/groups/livekit.js`, `call-presence*.js`, `group-call.svelte.js` and `components/groups/call/`; the in-call stage is loaded lazily so `livekit-client` never enters a route's static graph. Full guide: `docs/guides/publishing-to-nip29-groups.md`.

## Guest links

Guest links let a non-member join one running call via a call pass (kind 9025, `docs/protocol/nip29-call-passes.md`, `src/lib/groups/call-passes.js`) at `/call/<group pointer>#<code>`, without ever giving the guest a NIP-29 roster entry.

## Quick call

(video button in a one-to-one DM): `src/lib/groups/quick-call.js` creates a standalone ephemeral group (9007 with a bare `["ephemeral"]` tag; the relay deletes it itself once the call is over) plus a call pass, and sends the `/call/…#<code>` link as a NIP-17 message that `CallInviteCard` renders with the live state from the pass check.

## Scheduled meetings

are kind 31923 events with exactly one `h` tag (the group id) published to the group relay only (`src/lib/groups/meetings.js`, `schedule-meeting.js`; edits re-publish the same d-tag there via `edit-meeting.js`, renewing the guest pass with the same code so a shared link survives a reschedule); an optional guest link is a meeting pass (no `scope`, window from the meeting's start/end — see "Meeting passes" in `nip29-call-passes.md`), and `isChannelMeeting`/`withoutChannelMeetings` (`calendar-timing.js`) keep these events off every generic calendar surface, the IDB cache, and edit/share paths — their only home is the channel's `MeetingCard` and the community calendar's channel-calendar read. One opt-in exception, offered in open (world-readable, listed) channels only: the organiser can also list the meeting on the public calendar, which publishes a second ordinary kind 31923 (no `h` tag, d-tag `public-<meeting d>`, channel link as location) and marks the meeting `["listed", "public"]` (`src/lib/groups/public-meeting.js`).
