# 0001 Create a replaceable list only after relays confirmed it is absent

## Decision

Code that creates a replaceable event because "it does not exist yet" (the
communities follow set, relay sets, emoji lists, any `ensure…Exists`) first
asks the relays and creates the event only when relays that answered hold
none. A miss in the local EventStore, a timeout or relays that did not
answer count as "unknown", never as "absent".

## Why

A replaceable event is replaced by any newer one. Creating an empty list
because the local store had not loaded the real one yet replaced a user's
real list on every relay; the list could only be recovered because one
relay still held an older copy. The same race exists for every
create-if-missing pattern, and on account switches, where the check for one
account can finish after another account became active.

## How code follows it

- `ensureFollowSetExists` in `src/lib/helpers/community.js`: network check
  first, single flight, aborts when the active account changed meanwhile.
- Edits start from the latest copy of the event, never from a rebuilt one.
- A bootstrap is stamped one second in the past, so a real edit made in
  the same second wins: NIP-01 breaks equal `created_at` ties by event id,
  which is a coin flip.
