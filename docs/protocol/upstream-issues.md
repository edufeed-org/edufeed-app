# Problems found upstream

Bugs and gaps in libraries, tools and specs we depend on, found while
working on this app. Each entry says what we do about it meanwhile. When it
is reported upstream, add the link; when it is fixed and we use the fixed
version, remove the entry (and the workaround).

## applesauce

### `ShareFactory.share()` writes reposts without relay hints

NIP-18: the `e` tag of a repost "MUST include a relay URL". `ShareFactory`
(applesauce-common 6, `factories/share.js`) calls `setShareTags(event)`
without the hint functions that operation accepts, so `e`, `a` and `p` carry
no relay. A default from `getSeenRelays(event)` would cover most callers.

Meanwhile: `communityRepost.js` runs `setShareTags` again with hint
functions (a relay the event was seen on, else the author's outbox), which
fills the hints into the existing tags. Found 2026-12-24 (every kind 16 the
app had written lacked them). Not reported yet.

### `getEmojiPackEmojis()` passes values through untrimmed

`parseEmojiTags` (applesauce-common 6, `helpers/emoji-pack.js`) returns
shortcode and url as written. Kind 30030 packs exist with a trailing space
in the url, and every client that copies the emoji into an `emoji` tag
writes an invalid tag. Trimming there (or skipping such entries) would fix
it for all clients.

Meanwhile: `cleanPackEmojis()` in `helpers/emoji-autocomplete.js`. Not
reported yet.

## registry-of-kinds (`schema.yaml`)

Requirements the schema states that the NIPs do not, checked against the
NIP text on 2026-12-24 (registry at c3fb60f). Events that follow the NIP
fail validation:

| Kind  | Schema                               | NIP                                                                                                |
| ----- | ------------------------------------ | -------------------------------------------------------------------------------------------------- |
| 31922 | `location` required                  | NIP-52: optional                                                                                   |
| 31923 | `location` required; no `D` tag      | NIP-52: `location` optional, `D` required                                                          |
| 16    | content must be JSON                 | NIP-18: may be empty when an `a` tag is present                                                    |
| 1111  | `p` required; `k` only a kind number | NIP-22: `p` only when the parent has an author; `k` takes NIP-73 values (`web`) for external items |
| 7     | `h` must be 64 hex characters        | NIP-29: a group id is any string                                                                   |

In our tests: `KNOWN_REGISTRY_BUGS` in `protocol-schema.test.js` (31922, 31923) and the kind 16 case in `community-repost.test.js`; both fail when
upstream fixed the entry. Not reported yet.

## nak / fiatjaf.com/nostr `schema`

`nak validate` (nak 0.22.3) left four types of the schema unchecked
(`date`, `geohash`, `url`, `giturl`), stopped at the first problem of an
event, and with `FailOnUnknownKind` rejected known kinds as well.

Patched locally (not reported yet):

- `~/coding/nostr/nostrlib`, branch `schema-missing-types`: validators for
  the four types, `ValidateEventErrors()` returning every problem, the
  `FailOnUnknownKind` fix, and a test that fails when the schema uses a
  type without a validator.
- `~/coding/nostr/nak`, branch `validate-all`: `nak validate --all`; a
  separate `LOCAL ONLY` commit builds it against the local nostrlib
  and is installed as `nak-dev` (`go build -o ~/go/bin/nak-dev .`).
