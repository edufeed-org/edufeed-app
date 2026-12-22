# NIP-XX — Communikey Community Types & Group Membership

`draft` `optional`

**Status:** implemented and shipped by edufeed-app (community types, roster
gating, the `publisher` role, the `kind:30223` section override and the
publisher window). This document describes the shipped data model and is
open for external review.

It extends the Communikey community specification (kind `10222`). A
step-by-step implementer's walkthrough of the read and write paths is the
companion article "Sharing and reading community content in edufeed" (not published yet).

Relays differ in whether a `remove-user` (kind `9001`) clears the departed
member's `kind:39001` entry or retains a stale one; clients MUST NOT assume
either behavior when computing the current roster and roles.

## Abstract

A Communikey community (kind `10222`, identified by its pubkey) can operate in one
of three types:

| Type      | German UI label | Machinery                                           |
| --------- | --------------- | --------------------------------------------------- |
| open      | Offen           | plain 10222, no group                               |
| moderated | Moderiert       | 10222 + NIP-29 root group (public roster & roles)   |
| closed    | Geschlossen     | 10222 shell + E2E group engine (Concord/CORD today) |

The type is **derived, never declared**:

- `concord` pointer tag present → **closed**
- `membership` tag present → **moderated**
- neither → **open**

A `membership` tag and a `concord` tag MUST NOT coexist on the same 10222 (XOR).
Clients MUST treat an event violating this as invalid for type derivation and fall
back to **open**.

## Tags on kind 10222

### `membership` (top-level, moderated only)

```json
["membership", "<nip29-group-id>", "<wss://group-relay>"]
```

Points at the community's **root group** on a NIP-29 relay. The root group's
member list (kind `39002`) and admin list with roles (kind `39001`) are THE
community membership. Joining the community means joining this group; all
publish-access rules resolve against this single, publicly verifiable roster.

Channels are additional NIP-29 groups (see `group` below). Their rosters are
mirrored from the root group by admin fan-out; that mirroring is an
implementation detail, not semantics.

The root group MAY be `closed`; joining then happens via invite code or a
join request (kind `9021`) that an admin accepts with `put-user`.

### `access` (section-level, moderated only)

Placed inside a `content` section (after the `content` tag, like `k` tags):

```json
["access", "members"]
["access", "role", "<role-name>"]
```

- absent → any Nostr user may publish this content type to the community
- `members` → only pubkeys on the root group's current roster: `39002`
  unioned with every pubkey listed in `39001` (NIP-29 counts role holders as
  members, and some relays answer with a `39001` but no `39002`)
- `role` → only roster members holding `<role-name>` per the root group's 39001

`<role-name>` references a role defined in the root group.

#### The `publisher` role

`publisher` is the conventional role name for "may publish community
content, nothing more". Clients SHOULD offer it as a first-class choice
wherever they offer the `role` tier, and relays SHOULD advertise it in their
`kind:39003` as a role carrying no privilege.

Two consequences of NIP-29's data model are worth stating plainly, because
they surprise implementers:

1. **A publisher appears in `kind:39001`, the "admins" list.** NIP-29 has no
   other place to record a role — 39002 carries bare pubkeys. Clients MUST
   NOT infer moderation authority from 39001 membership alone; they should
   read the role names and present a publisher as a publisher.
2. **Relays MUST NOT grant moderation power on the strength of holding _a_
   role.** A relay that authorises `kind:9000`-`9020` for "any member with
   any role" hands every publisher the moderator's powers. Authorisation
   belongs to specific role names.

A `kind:9000` (`put-user`) replaces the target's entire role set, so clients
granting or revoking one role MUST rebuild the set from the roles that member
already holds.

### `application` (top-level, moderated only) — deprecated

```json
["application", "30168:<pubkey>:<d-tag>", "<wss://relay-hint>"]
```

An earlier revision used this tag to point at a form template (kind `30168`)
that served as a structured join flow, with the encrypted response (kind
`1069`) addressed to the root group's admins. The flow was withdrawn: joining
a moderated community is a bare NIP-29 join request (kind `9021`), with an
invite `code` tag when the group is `closed`; approval is a `put-user` (kind
`9000`), optionally with a role. Clients MUST NOT write the tag. They MAY
preserve one that an existing 10222 already carries and MUST strip it when
the community flips to open.

### `group` (top-level, channels; moderated only)

```json
["group", "<nip29-group-id>", "<wss://group-relay>", "<name>?", "<access>?"]
```

One tag per channel. Slot 5 `access`: `members` (roster mirrored from root) or
`invited` (explicit subset); absent = world-open. Channel world-_readability_ is
determined by ONE rule everywhere: the channel's `39000` lacking the `private`
flag, capped by the relay's NIP-11 `auth_required`.

### `concord` (top-level, closed only)

```json
["concord", "<area-id>", "<wss://relay>"]
```

Points at the community's E2E group engine (Concord/CORD). A future engine gets
its **own tag name**; the pointer tag identifies the engine ("closed" is a
product concept with a swappable engine). A closed community's 10222 carries no
content sections — the public 10222 + kind-0 exist only as a discoverable shell
("invitation required"). Content sections on a closed community's 10222 MUST be
ignored.

## Kind 30223 — content-section override (moderated only)

A community's content sections live on its `kind:10222`, which is addressable
by the community pubkey and therefore signable only by whoever holds the
community key. The people who run a moderated community are its root-group
admins, who do not hold that key — so without this every change to the
community's public surface has to go through the key-holder.

A `kind:30223` carries a section block on its author's own signature:

```json
{
  "kind": 30223,
  "tags": [
    ["d", "<community-pubkey>"],
    ["h", "<community-pubkey>"],
    ["content", "Materialien"],
    ["k", "30142"],
    ["access", "role", "publisher"]
  ]
}
```

The tag grammar inside the section block is exactly the 10222's, so one
parser serves both.

**Validity.** An override counts only if its `d` tag equals the community
pubkey AND its author is, _at read time_, either the community pubkey itself
or listed in the root group's current `kind:39001` **with a moderation
role** (`admin`, `king` or `moderator`). Being listed is not enough: `39001`
also carries publisher-only and custom-role holders, and a publisher must
not be able to reshape the community's sections. Judging against the
current roster rather than the roster at signing time makes the rule
retroactive in the same way `access` already is: demoting an admin revokes
their override with nothing to delete. Communities with no `membership`
pointer have no roster to judge against, so open and closed communities MUST
ignore `kind:30223` entirely.

**Precedence.** Among valid overrides the newest `created_at` wins, ties
broken by the lower event id so every client picks the same one. That winner
replaces the 10222's section block **as a whole** — never merged
section-by-section — but only while it is newer than the `kind:10222` itself.
An owner editing their community therefore reasserts control by the ordinary
act of saving. Clients SHOULD seed the owner's editing UI from the _effective_
sections so that save absorbs the admins' configuration rather than silently
reverting it.

**What an override may not carry.** Only `content`, `k` and `access` tags are
honoured. Per-section `["r", <url>, "content"]` relays, profile-list `a` tags,
badge requirements and form references MUST be ignored on a `kind:30223`, and
clients MUST NOT write them there: where a community's content is stored, and
its legacy gating, remain the key-holder's. The `["strict","content"]` marker
likewise stays a property of the 10222.

Because outsiders need the section block to render a community's tabs at all,
a `kind:30223` is an ordinary public event and MUST NOT be published only to
an auth-gated group relay.

## Semantics

### Gating is write-gating

`access` rules restrict who counts as an author of community content. They never
restrict reading: a moderated community's content pages are world-readable.

Enforcement is layered:

1. **Display filtering (normative for clients):** when rendering a gated content
   section, clients MUST only render events whose author satisfies the section's
   `access` rule against the **current** roster/roles. Removal from the roster
   retroactively removes that author's content from the community view (the
   events remain on relays and in global/discovery contexts).

   Content also reaches a community as a NIP-18 repost (kind `6` or `16`)
   that carries the community's `h` tag; the repost is discovered by the same
   `#h` filter. For a repost the rule is applied to the **sharer**: it
   renders when the sharer satisfies the section's `access` rule, whether or
   not the original author does. The referenced event is displayed
   attributed to its author, with the sharer shown alongside.

2. **Relay enforcement (optional):** a community relay MAY enforce the same rule
   at write time by resolving the `membership` pointer and checking `39002`/
   `39001` on the group relay. Client behavior is identical either way.
3. Composer-side checks are UX guidance only.

An event h-tagged to multiple communities is evaluated per community; it may
render in one and be filtered in another.

### Removing content

Content enters a community by carrying its pubkey in an `h` tag — directly on
the event, or on a NIP-18 repost (kind `6`/`16`) of it. Nothing in Nostr lets
anyone but the author delete such an event: NIP-09 is author-only (clients
MUST check the deletion's pubkey against the target's), and NIP-29's
`delete-event` (kind `9005`) covers only events the group relay itself holds
under the group's `h`, which community content never is. What the people
running a community can do is publish their own signed opinion that an item
does not belong there, and have readers honour that opinion when it comes from
someone with authority. That is NIP-32's "distributed moderation" use case, so
a removal is a NIP-32 label (kind `1985`):

```json
{
  "kind": 1985,
  "tags": [
    ["L", "communikey.moderation"],
    ["l", "remove", "communikey.moderation"],
    ["h", "<community-pubkey>"],
    ["k", "<kind-of-the-removed-event>"],
    ["e", "<event-id>", "<relay-hint>"],
    ["a", "<kind>:<pubkey>:<d-tag>", "<relay-hint>"]
  ],
  "content": "<optional reason>"
}
```

- `h` scopes the removal to ONE community: the same event may stay in every
  other community that shows it.
- `e` names the removed event. `a` is added for addressable kinds so that an
  edit (new id, same `d`) does not resurrect the item. A removal MAY name
  several targets; clients SHOULD write one label per item so that undoing it
  is a single deletion.
- `k` mirrors the removed event's kind, for filtering.
- The removed event is NOT touched: it stays on the relays, on its author's
  profile, in discovery and in other communities. A removal targets the
  content, not the share that brought it in — the item leaves the community
  however it arrived (direct `h` tag, any repost, legacy `30222`) and stays out
  if someone shares it again.

**Validity.** A label counts only if, _at read time_, its author is the
community pubkey itself, or — on a moderated community — holds a moderation
role (`admin`, `king` or `moderator`) on the root group's current
`kind:39001`. This is the same rule as the `kind:30223` override, for the
same reason: a publisher-only or custom-role entry must not be able to hide
content, and judging against the current roster makes removals retroactive —
demoting a moderator revokes everything they removed, with nothing to delete.
Open communities therefore have one authority (the key holder); closed
communities too, until a public roster rule for Concord areas exists.

**Reading.** Clients query
`{"kinds": [1985], "#h": ["<community-pubkey>"], "#L": ["communikey.moderation"]}`
on the community's relays plus their general lookup relays (a label lives on
its signer's outbox as well), keep the valid ones, and drop every item whose
id or address a valid label names. Like the section override, a removal is an
ordinary public event: it MUST NOT be published only to an auth-gated group
relay, because the logged-out readers the community page serves must see it.

**Undo.** Restoring an item is the label author's own NIP-09 deletion of the
label — standard behaviour every relay and client already implements. It
follows that only whoever removed an item can restore it (a moderator their
own removals, the key holder the community-signed ones); another moderator
cannot delete a colleague's label. Clients SHOULD list the current removals
with their authors so moderators see what their colleagues removed.

**Publishing.** A removal is published to the community's relays (where its
readers look) and the signer's write relays. When the acting user both holds a
moderation role and the community key, clients SHOULD sign with the user's own
key: the label then records who acted, and demotion revokes it.

### Follower ≠ member

Following a community (client-side follow lists) is open to anyone for every
type and is unrelated to membership. Membership exists only for moderated
(NIP-29 roster) and closed (encrypted engine roster) communities.

### Channel calendars

A community calendar shows the NIP-52 calendar events h-tagged with the
community pubkey **and** the ones h-tagged with the id of one of its channels:
the root `membership` group, the channels discovered under it, and every
`group` pointer. Clients read the latter from each channel's group relay with
**one REQ per channel** (`{"kinds":[31923,5,9005],"#h":["<channel id>"]}`),
authenticating with NIP-42 first: a private channel answers its members only,
and a relay closes a REQ that names any group the reader may not see — so
combining channels in one REQ would hide the readable ones too. Meetings
named by a `5` (author) or `9005` (moderator) deletion are dropped. A channel
meeting carries exactly one `h` tag — never a community-pubkey `h` and a
group-id `h` on one event. It lives only on the group relay, so clients show
it read-only: named by its channel, linked to the channel, and kept out of
every surface that would republish, share, repost, RSVP to, geocode or cache
it.

### Type transitions

- **open → moderated:** create root group (owner as admin), add `membership`
  tag. All existing content sections start with no `access` tag (= everyone);
  tightening is a separate deliberate act. Followers are not auto-added to the
  roster.
- **moderated → open:** remove `membership`, all `access` tags, and all `group`
  channel tags (the underlying groups persist on their relay). Any
  `kind:30223` overrides stop applying on their own — without a `membership`
  pointer there is no roster to validate their authors against — so they need
  no cleanup.
- **closed** is fixed at creation. No transitions to or from closed.

### Legacy

Section-level profile-list references (`30000:...`) and badge requirements
(`30009:...`) are read-only legacy; clients honoring this spec MUST NOT write
them — with one sanctioned exception: the **publisher window** below, which
writes exactly one profile list (`d` = `publishers`) on communities carrying a
`concord` pointer. Kind `30222` targeted publications remain read-only legacy.

Clients SHOULD NOT offer creating new profile-list gating; they MAY preserve
existing profile-list tags when editing a legacy community. Flipping a
community to moderated MUST strip them. As a deliberate transitional
exception, a client editing an existing legacy-gated **open** community MAY
continue to surface that community's form-gating UI rather than tearing it
out mid-edit.

## Publisher window (Schaufenster) for concord communities

A community with a `concord` pointer keeps its membership end-to-end
encrypted — which makes publicly _verifiable_ member-gating of its public
sections structurally impossible (a reader cannot check authorship against a
roster nobody may see). The publisher window resolves this with a **consented
public subset** of the private membership:

- **Publisher role (private).** Inside the Concord area, the owner creates a
  CORD-04 role named `Publisher` and grants it to members. Grants are E2E;
  the world learns nothing.
- **Publisher consent (private).** Listing a member publicly REQUIRES that
  member's explicit acceptance. A member accepts or revokes by publishing a
  **kind `3320`** rumor to the area's guestbook plane with tags
  `["t", "publisher-window"]` and `["status", "accepted"]` (or `"revoked"`).
  Latest rumor per member wins. Consent is E2E like every guestbook rumor.
- **Public roster.** Once BOTH the grant and the acceptance exist, the
  community key publishes/updates a NIP-51 follow set
  `kind 30000, d = "publishers"` listing the consenting publishers' `p` tags.
  Revoking the role OR the consent MUST remove the pubkey on the next update.
  Because only the community key signs this list, updates happen when a
  key-holding client is online — acceptance-to-listing latency is expected.
- **Section gating.** The community's public sections reference the list with
  the standard profile-list form
  `["a", "30000:<community-pubkey>:publishers", "<relay-url>"]`. Readers
  verify the public window exactly as for any profile-list-gated section:
  only posts authored by listed publishers (or the community key itself)
  belong to the section.

Privacy properties: the public list discloses ONLY consenting publishers —
never the membership size or any other member. A publisher self-discloses by
authoring public posts regardless; the list adds no information beyond that.
`access` tiers (`members`/`role`) remain moderated-only — they require the
public NIP-29 roster and MUST NOT appear on concord-pointed communities.

In-area sharing is unaffected: any member writes inside the area's channels
(E2E); the publisher window governs only the community's public sections.

**Window sections and type derivation.** A GESCHLOSSEN community opens its
window by declaring content sections that carry the publishers-list gate —
the owner picks which content types the window exposes, and each becomes a
regular `content` section (`["content", <Name>]` + `k` tags) whose only gate
is the publishers list. Type derivation treats these sections as part of the
closed shape: a concord community counts as OPEN only while it has at least
one content section **not** gated by its own publishers list. A community
whose public surface is exclusively window sections therefore stays
GESCHLOSSEN (clients may display it as "Privat mit Schaufenster"), and
clients SHOULD surface the window sections to the public — hiding them
defeats the window. Updating the publishers list MUST NOT itself add or
remove section gates; the window's section set is the owner's separate,
explicit choice.

## Future extensions (recorded, not specified)

- **Discoverable closed communities:** Armada-style invite links (expiry, label)
  with a "share to discovery" option that publishes the link secret, making a
  closed community publicly joinable while staying E2E.
