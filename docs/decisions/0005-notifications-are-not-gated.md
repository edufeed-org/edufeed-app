# 0005 The inbox reads ungated relays, also in gated mode

## Decision

Notifications always query the fallback relays and the user's NIP-65 read
relays, also when gated mode limits content to the app relays.

## Why

Notifications are personal signals that tag the user, like the social
content WoT filtering leaves alone. Other clients publish reactions and
replies to their own users' write relays; a gated inbox would miss them
without any sign.

## How code follows it

- `getNotificationRelays()` and `initializeInbox()` in
  `src/lib/services/inbox-service.svelte.js`. Do not re-gate them.
- Unknown senders are folded on display (see "DMs & Inbox" in AGENTS.md),
  not filtered by relay choice.
