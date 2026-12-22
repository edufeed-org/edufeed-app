---
name: communikey
description: Communikey protocol for Nostr communities. Use when implementing community creation, following (join/leave via the kind 30000 follow set), h-tagged content and reposts, legacy targeted publications, or working with kinds 10222, 30000, 30223, 30222. Covers community definition events, community types (open / moderated / closed), and cross-community content sharing.
---

# Communikey Protocol

A standard for creating, managing, and publishing to communities on Nostr using existing key pairs and relays.

## Key Principles

- Any existing npub can become a community (the pubkey IS the community identifier)
- Any existing publication can be targeted at multiple communities
- Communities define their own content types and publishing conditions
- No relay-specific implementations required

## Event Kinds

| Kind  | Type        | Purpose                                                             |
| ----- | ----------- | ------------------------------------------------------------------- |
| 10222 | Replaceable | Community definition                                                |
| 30000 | Addressable | Follow set `d=communities` — the user's joined communities (NIP-51) |
| 30223 | Addressable | Section override by root-group moderators (moderated communities)   |
| 30222 | Addressable | Targeted publication — **legacy, read-only**                        |

Kind 30382 (the original "community relationship" event) is retired: the app migrated to the kind 30000 follow set in commit 71283dba and neither writes nor reads 30382.

Community **type** is derived from the 10222, never declared: `["concord", id, relay]` → closed, `["membership", groupId, relay]` → moderated (NIP-29 root group roster), neither → open. Normative spec: `docs/protocol/communikey-groups.md`. Every kind with its spec and status: `src/lib/protocol/kinds.js`.

---

## Kind 10222: Community Definition

A community is created when a keypair publishes a kind 10222 event. The pubkey becomes the unique community identifier. Community name, picture, and description come from the pubkey's kind 0 metadata.

```json
{
  "kind": 10222,
  "pubkey": "<community-pubkey>",
  "tags": [
    ["r", "<relay-url>"],
    ["blossom", "<blossom-url>"],
    ["mint", "<mint-url>", "cashu"],
    ["strict", "content"],

    ["content", "Chat"],
    ["k", "9"],

    ["content", "Calendar"],
    ["k", "31922"],
    ["k", "31923"],

    ["content", "Article"],
    ["k", "30023"],
    ["access", "role", "publisher"],

    ["location", "<location>"],
    ["g", "<geohash>"],
    ["description", "Override profile description"]
  ],
  "content": ""
}
```

### Tag Reference

| Tag           | Purpose                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `r`           | Relay URLs (first is main relay); `["r", url, "enforced"]` marks a relay that stores only allowed authors' content, always written to when publishing into the community |
| `blossom`     | Blossom server URLs                                                                                                                                                      |
| `mint`        | Cashu mint URL                                                                                                                                                           |
| `content`     | Content type section name                                                                                                                                                |
| `k`           | Event kind (within content section)                                                                                                                                      |
| `strict`      | `["strict", "content"]` — content sections are exhaustive (see below)                                                                                                    |
| `fee`         | `[kind, amount, "sat"]` admission fee                                                                                                                                    |
| `exclusive`   | `"true"` if content ONLY for this community                                                                                                                              |
| `access`      | Who may publish in the section (moderated communities, see Publishing Permissions)                                                                                       |
| `a`           | **Legacy:** badge `30009:…` or profile list `30000:…` requirement, read only                                                                                             |
| `location`    | Community location                                                                                                                                                       |
| `g`           | Geohash                                                                                                                                                                  |
| `description` | Override profile description                                                                                                                                             |

### Strict Content Declarations

The bare marker tag `["strict", "content"]` declares that the event's content sections are an exhaustive, owner-reviewed list. Clients then filter navigation tabs and content-creation UIs down to the declared kinds.

Read rules (clients MUST fail open):

- No community event loaded → show everything
- No `["strict", "content"]` marker → legacy definition; declarations are advisory only, show everything
- Marker present but zero `content` sections → show everything
- Marker present + content sections → filter tabs/actions to the declared kinds

Write rule: clients whose editing UI presents the full content-type vocabulary (so a save is a deliberate, exhaustive choice) always write the marker. When editing a legacy definition, pre-enable all content types so saving preserves the status quo and the owner unchecks deliberately.

Rationale: legacy definitions were written by clients that displayed all content types regardless of declarations. Filtering on their section lists would silently hide existing community content after an app update.

---

## Kind 30000: Following a Community

A user's communities are ONE NIP-51 follow set: kind 30000, `d` = `communities`, one `p` tag per community pubkey, published to the user's own write relays. Join = append a `p` tag, leave = remove it; every change replaces the whole event with a strictly newer `created_at` (same-second replacements lose the NIP-01 tiebreak half the time — see the follow-set wipe incident).

```json
{
  "kind": 30000,
  "pubkey": "<user-pubkey>",
  "tags": [
    ["d", "communities"],
    ["p", "<community-pubkey>"],
    ["p", "<another-community-pubkey>"]
  ],
  "content": ""
}
```

### Query User's Communities

```javascript
{ kinds: [30000], authors: [userPubkey], '#d': ['communities'] }
```

Use `src/lib/helpers/community.js` (`joinCommunity` / `leaveCommunity`, actionRunner-backed) and `src/lib/stores/joined-communities-list.svelte.js`; never build the event by hand.

### Following ≠ membership

Following is open to anyone for every community type. **Membership** exists only for moderated communities (the NIP-29 root group's kind 39002 ∪ 39001, pointed at by the 10222's `membership` tag; join = kind 9021 + optional invite `code`, see `src/lib/groups/`) and closed communities (encrypted Concord roster). There is no public "members of an open community" query — open communities have followers only.

---

## Kind 30222: Targeted Publication

Targets existing content at one or more communities (max 12).

```json
{
  "kind": 30222,
  "pubkey": "<author-pubkey>",
  "tags": [
    ["d", "<unique-id>"],
    ["e", "<event-id>"],
    ["k", "<kind-of-content>"],
    ["p", "<community1-pubkey>"],
    ["r", "<community1-relay>"],
    ["p", "<community2-pubkey>"],
    ["r", "<community2-relay>"]
  ],
  "content": ""
}
```

### Reference Types

**Event reference (`e` tag):**

```json
["e", "<event-id>", "<relay-hint>", "<pubkey-hint>"]
```

**Addressable reference (`a` tag):**

```json
["a", "<kind>:<pubkey>:<d-tag>", "<relay-hint>"]
```

### Query Targeted Publications for Community

```javascript
{
  kinds: [30222],
  '#p': [communityPubkey],
  '#k': ['31922', '31923']  // Optional: filter by content kind
}
```

---

## Content in a Community (h-tag)

All new content targets a community with an `h` tag carrying the community pubkey, directly on the content event; one `h` tag per community. Kind 9 (chat) and 11 (forum) are exclusive: exactly one community. Sharing someone else's event into a community is a NIP-18 repost (kind 6/16) with the `h` tags, never a kind 30222.

```json
{
  "kind": 9,
  "tags": [["h", "<community-pubkey>"]],
  "content": "Hello community!"
}
```

### Query Exclusive Content

```javascript
{
  kinds: [9],
  '#h': [communityPubkey]
}
```

---

## Combining Direct + Targeted Content

To get all content for a community, query three sources (`src/lib/loaders/community-content-loader.js` does this):

1. **Direct content** with `h` tag — on the community's `r` relays + app relays for the kind
2. **NIP-18 reposts** (kind 6/16) with `h` tag — on the broad lookup relay set (they live on the sharer's outbox), then resolve their `e`/`a` references
3. **Legacy targeted publications** (kind 30222) with `p` tag, then resolve references — read-only, nothing writes them anymore

```javascript
// Direct content
const directFilter = {
  kinds: [31922, 31923],
  '#h': [communityPubkey]
};

// Reposts (createCommunityReposts in helpers/communityRepost.js writes one
// kind 6/16 with one h-tag per target community)
const repostFilter = { kinds: [6, 16], '#h': [communityPubkey] };

// Legacy targeted publications
const targetedFilter = {
  kinds: [30222],
  '#p': [communityPubkey],
  '#k': ['31922', '31923']
};
```

Never add an `authors:` restriction to these filters — the h-tag IS the scoping. Access gating is applied AFTER loading, per section, against the current roster (`useCommunityAccess` → `getAllowedAuthors(section)`; an item passes when its author OR its sharer is allowed).

---

## Publishing Permissions (per section)

Current spec (moderated communities only — needs a `membership` pointer, otherwise the tag is ignored and the section is open):

```json
["content", "Learning"],
["k", "30142"],
["access", "role", "publisher"]     // or ["access", "members"]
```

- no `access` tag → everyone may publish
- `members` → root group 39002 ∪ 39001
- `role` → 39001 entries carrying that role (`publisher` = publish-only convention; `admin`/`king`/`moderator` are the moderation roles — never infer moderation from 39001 membership alone)
- the community key always passes; first `access` tag wins; malformed → open

Gating is WRITE gating enforced by the reader: relays accept anything, clients drop non-passing authors at render time, retroactively. Helpers: `src/lib/groups/roster-access.js`, `src/lib/helpers/share-permission.js`.

**Legacy, read-only** (still parsed, never written by new flows): profile lists `["a", "30000:<pubkey>:<d>", relay]` and badges `["a", "30009:<community-pubkey>:writer"]`. The one sanctioned profile-list write is the Concord publisher window (`30000:<community>:publishers`, `src/lib/concord/publisher-window.js`).

---

## Removing Content from a Community

Nobody can delete another person's event (NIP-09 is author-only). A community moderator publishes a NIP-32 label instead: kind 1985, `["L", "communikey.moderation"]`, naming the item; readers hide the item when the label comes from someone with authority over the community. The label is undoable (delete the label). Code: `src/lib/groups/content-removal.js`.

---

## Best Practices

1. **Publish the follow set to the user's write relays** (NIP-65)
2. **Never create the follow set from a local miss**: only after the relays confirmed it is absent
3. **Cache community metadata** (kind 10222) to reduce queries
4. **Gate on read, per section**, against the current roster; never restrict the query by author
