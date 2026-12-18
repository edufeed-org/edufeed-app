# Event kinds

<!-- Generated from src/lib/protocol/kinds.js by scripts/generate-kinds-doc.mjs. Do not edit. -->

Every Nostr event kind edufeed-app reads or writes, grouped by where its
definition lives. The registry and its tests are in `src/lib/protocol/`;
where the app knowingly differs from a spec is in `deviations.md`.

## Defined in a merged NIP (82)

| Kind | Name | Spec | Notes |
| --- | --- | --- | --- |
| 0 | User metadata | NIP-01 |  |
| 1 | Short text note | NIP-10 |  |
| 3 | Follows | NIP-02 |  |
| 4 | Encrypted direct message | NIP-04 | legacy: read only; for clients that still send NIP-04 DMs |
| 5 | Event deletion request | NIP-09 |  |
| 6 | Repost | NIP-18 |  |
| 7 | Reaction | NIP-25 | also "waves": reactions to a kind 0 profile |
| 8 | Badge award | NIP-58 |  |
| 9 | Chat message | NIP-C7, NIP-29 | community chat carries `h` |
| 11 | Forum thread | NIP-7D |  |
| 13 | Seal | NIP-59 |  |
| 14 | Direct message | NIP-17 |  |
| 15 | File message | NIP-17 |  |
| 16 | Generic repost | NIP-18 |  |
| 17 | Reaction to a website | NIP-25 |  |
| 1018 | Poll response | NIP-88 |  |
| 1059 | Gift wrap | NIP-59; also CORD-01 streams | NIP-17 DMs (dm-service.svelte.js); Concord streams |
| 1063 | File metadata | NIP-94; NIP-DC for webxdc | image license attestations; webxdc discovery (`m` application/x-webxdc) |
| 1068 | Poll | NIP-88 |  |
| 1111 | Comment | NIP-22 |  |
| 1621 | Git issue | NIP-34 |  |
| 1985 | Label | NIP-32 |  |
| 9000 | Group: put user | NIP-29 |  |
| 9001 | Group: remove user | NIP-29 |  |
| 9005 | Group: delete event | NIP-29 |  |
| 9007 | Group: create group | NIP-29 |  |
| 9008 | Group: delete group | NIP-29 |  |
| 9009 | Group: create invite | NIP-29 |  |
| 9010 | Group: update pin list | NIP-29 | replaces the WHOLE pin list (`e`/`a` tags, none = clear) |
| 9021 | Group join request | NIP-29 |  |
| 9022 | Group leave request | NIP-29 |  |
| 9735 | Zap receipt | NIP-57 |  |
| 9802 | Highlight | NIP-84 |  |
| 10000 | Mute list | NIP-51 |  |
| 10001 | Pin list | NIP-51 |  |
| 10002 | Relay list metadata | NIP-65 |  |
| 10003 | Bookmark list | NIP-51 |  |
| 10004 | Communities list | NIP-51 |  |
| 10005 | Public chats list | NIP-51 |  |
| 10006 | Blocked relays list | NIP-51 |  |
| 10007 | Search relays list | NIP-51 |  |
| 10008 | Profile badges | NIP-58 |  |
| 10009 | User groups | NIP-51, NIP-29 |  |
| 10015 | Interests list | NIP-51 |  |
| 10030 | User emoji list | NIP-51, NIP-30 |  |
| 10050 | DM relay list | NIP-17 | a default is published at signup (DM_RELAYS) |
| 10063 | Blossom server list | NIP-B7 (Blossom BUD-03) |  |
| 22242 | Client authentication | NIP-42 |  |
| 24133 | Nostr Connect | NIP-46 |  |
| 24242 | Blossom authorization | NIP-B7 (Blossom BUD-01) |  |
| 27235 | HTTP auth | NIP-98 |  |
| 30000 | Follow set | NIP-51 | d=communities: the communities a user follows |
| 30002 | Relay set | NIP-51 | per-category app relay overrides, d = <APP_NAME>/<category> |
| 30003 | Bookmark set | NIP-51 |  |
| 30004 | Curation set | NIP-51 |  |
| 30008 | Profile badges (old form) | NIP-58 | legacy: read only; NIP-58 moved profile badges to kind 10008 |
| 30009 | Badge definition | NIP-58 | legacy: read only; old community access control; read and deleted only |
| 30015 | Interest set | NIP-51 |  |
| 30023 | Long-form article | NIP-23 |  |
| 30024 | Long-form draft | NIP-23 | unlisted preview; publishDraft turns it into a 30023 |
| 30030 | Emoji set | NIP-51, NIP-30 |  |
| 30078 | Application-specific data | NIP-78 |  |
| 30312 | Interactive room | NIP-53 | legacy: read only; old community meet rooms, redirected only |
| 30313 | Conference event | NIP-53 | legacy: read only; old community meet rooms, redirected only |
| 30382 | User assertion (trust score) | NIP-85 |  |
| 30617 | Git repository announcement | NIP-34 |  |
| 30818 | Wiki article | NIP-54 |  |
| 31234 | Draft wrap | NIP-37 |  |
| 31922 | Date-based calendar event | NIP-52 |  |
| 31923 | Time-based calendar event | NIP-52 |  |
| 31924 | Calendar | NIP-52 |  |
| 31925 | Calendar event RSVP | NIP-52 |  |
| 31989 | Handler recommendation | NIP-89 |  |
| 31990 | Handler information | NIP-89 |  |
| 39000 | Group metadata | NIP-29 |  |
| 39001 | Group admins | NIP-29 |  |
| 39002 | Group members | NIP-29 |  |
| 39003 | Group roles | NIP-29 |  |
| 39004 | Group LiveKit participants | NIP-29 |  |
| 39005 | Group pinned events | NIP-29 | relay mirror of the latest 9010 (groups/pins.js folds the 9010 if absent) |
| 39089 | Starter pack | NIP-51 |  |
| 39701 | Web bookmark | NIP-B0 |  |

## Named in the upstream kind registry, defined outside the NIPs repo (7)

| Kind | Name | Spec | Notes |
| --- | --- | --- | --- |
| 3308 | Concord control edition | CORD |  |
| 3313 | Concord direct invite | CORD-05 |  |
| 8333 | On-chain zap | CORD (zaps) |  |
| 13303 | Concord invite list | CORD |  |
| 30040 | Publication index | NKBIP-01 | types: academic, lesson-series |
| 30041 | Publication content | NKBIP-01 |  |
| 33301 | Concord invite bundle | CORD-05 |  |

## Defined by a spec outside the NIPs repo, not registered upstream (20)

| Kind | Name | Spec | Notes |
| --- | --- | --- | --- |
| 178 | Cordn multi-device sync inner event | Cordn (applesauce MLS channels) |  |
| 1069 | Form response | NIP-101 draft (Formstr) | also encrypted membership applications |
| 3320 | Concord publisher consent | CORD |  |
| 9450 | Webxdc session state | Armada webxdc wire format |  |
| 10222 | Community definition | Communikey |  |
| 13302 | Concord community list | CORD | self-encrypted |
| 20001 | Presence heartbeat | Buzz presence |  |
| 20444 | Pomegranate operator registration | Pomegranate |  |
| 20445 | Pomegranate account registration | Pomegranate |  |
| 24450 | Webxdc realtime message | Armada webxdc wire format |  |
| 30142 | Educational resource (AMB) | NIP-AMB (edufeed/nips, AMB.md) |  |
| 30168 | Form template | NIP-101 draft (Formstr) | responses are kind 1069 |
| 30175 | Agent persona | NIP-AP (Buzz) |  |
| 30177 | Agent ownership record | NIP-AP (Buzz) |  |
| 30222 | Targeted publication | Communikey | legacy: read only |
| 30301 | Kanban board | NIP-100 draft |  |
| 30302 | Kanban card | NIP-100 draft |  |
| 39737 | SKOS concept scheme | NIP-VOCAB (edufeed/nips, VOCAB.md) | published from the edufeed/vocabs repo |
| 39738 | SKOS concept | NIP-VOCAB (edufeed/nips, VOCAB.md) |  |
| 39739 | SKOS collection | NIP-VOCAB (edufeed/nips, VOCAB.md) |  |

## Defined only by this app (6)

| Kind | Name | Spec | Notes |
| --- | --- | --- | --- |
| 1070 | Form request | app: a form sent to one person (src/lib/helpers/forms.js) |  |
| 8571 | Kanban patch | edufeed kanban editor | only routed to the kanban relays here, never read or written |
| 9025 | Group call pass | docs/protocol/nip29-call-passes.md |  |
| 20002 | Call broadcast | docs/protocol/nip29-ephemeral-groups.md |  |
| 30146 | Learning module | wiki article edufeed-learning-module | LiaScript or Markdown course (`m` tag) |
| 30223 | Community section override | docs/protocol/communikey-groups.md |  |
