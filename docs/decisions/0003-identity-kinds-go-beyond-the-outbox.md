# 0003 Profile and relay lists are published beyond the author's write relays

## Decision

Identity kinds (`IDENTITY_KINDS` in `src/lib/helpers/identity-kinds.js`:
profile, contact list, relay list, DM relay list, Blossom server list,
profile badges) are published to the author's NIP-65 write relays plus the
identity broadcast set (`getIdentityBroadcastRelays()`: indexer, relay-list
lookup and fallback relays, not gated). Once per session the account's own
stored profile and relay list are published again, without re-signing.

## Why

The outbox model cannot carry identity alone: the event that says where to
find a user is confined to the relays it already names. When another client
had narrowed a user's relay list to one relay, the profile written here
reached no other client; users then retyped their name elsewhere and lost
what they had set here. Other clients (Amethyst among them) publish these
kinds everywhere for the same reason.

## How code follows it

- `computePublishRelays` adds the broadcast set for identity kinds.
- `src/lib/services/identity-rebroadcast.js` runs once per session at login.
- A deployment that must keep profiles in-house points `INDEXER_RELAYS` and
  `FALLBACK_RELAYS` at its own relays.
