# Where edufeed-app differs from a spec

Places where the app's own code knowingly does something a spec does not
describe, or reads data in a form the spec has left behind. Each entry
names the code that does it. Relay behaviour is not listed here.

Add an entry when you write a tag, kind or meaning that no spec defines,
and remove it when the spec or the code catches up. Kinds that are ours
alone are listed in `kinds.md` (status "Defined only by this app").

## Meanings the spec does not give

### `h` outside NIP-29 groups

NIP-29 defines `["h", <group id>]` as "this event belongs to the group with
this id on its hosting relay". Communikey uses `["h", <community pubkey>]`
on ordinary relays to place content in a community (articles, threads,
calendar events, wiki, reposts). For a moderated community the NIP-29 root
group has a different id (a random string), so other NIP-29 clients see
the group's chat but none of the community content.

Code: `src/lib/loaders/community-content-loader.js`,
`src/lib/services/publish-service.js`, `src/lib/helpers/communityRepost.js`.
Status: a design that makes the community pubkey the root group id is
under review; nothing is built.

### Publications (kind 30040, NKBIP-01)

An `academic` publication has no `a` tags to kind 30041 sections, because
its content lives outside Nostr (DOI, `source`). A `lesson-series`
carries its parts as `a` tags to kind 30023 articles, in reading order.
Both add flattened extension tags (creators, subject, language, license).

Code: `src/lib/helpers/publication/publicationTags.js`.

### Calendar participants without an npub (NIP-52)

NIP-52 names participants with `p` tags. People without a Nostr account are
written as `["participant", <name>, "", <role>]`, the same slot layout.

Code: `src/lib/helpers/calendar.js`.

### Group meetings (NIP-52 inside NIP-29)

A meeting of a group channel is a kind 31923 with exactly one `h` tag (the
group id), published to the group relay only. `["listed", "public"]` marks
a meeting that also has a public copy (a second kind 31923 without `h`).

Code: `src/lib/groups/meetings.js`, `src/lib/groups/public-meeting.js`.

### Section access in a community definition (kind 10222)

`["access", "members"]` and `["access", "role", <role>]` after a `content`
section restrict who may publish there. They are an edufeed extension of
Communikey, described in `communikey-groups.md`, and enforced by readers.

Code: `src/lib/groups/section-access.js`, `src/lib/groups/roster-access.js`.

### Form field types (NIP-101 forms, kinds 30168 / 1069)

Field types are written with our names (`text`, `textarea`, `radio`,
`select`, `checkbox`, …). Formstr uses other names (`shortText`,
`longText`, `radioButton`, `dropdown`, `checkboxes`). Forms from Formstr
are translated on read; forms written here carry our names, which Formstr
does not know.

Code: `src/lib/helpers/forms/format.js` (`RENDER_ELEMENT_SYNONYMS`).

## Old forms the app still reads

| What                                         | Spec now                        | Read because                   | Code                                                                                 |
| -------------------------------------------- | ------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------ |
| Kind 4 DMs                                   | NIP-17 replaced NIP-04          | some clients still send them   | `src/lib/services/dm-service.svelte.js`                                              |
| NIP-04 encrypted mute lists                  | NIP-51 private items use NIP-44 | lists written by older clients | `src/lib/stores/mute-list.svelte.js`                                                 |
| Kind 30008 profile badges                    | NIP-58 moved them to kind 10008 | older profiles                 | `src/lib/stores/badge-awards.svelte.js`                                              |
| Kind 30222 targeted publications             | Communikey now uses `h` tags    | old community content          | `src/lib/loaders/community-content-loader.js`                                        |
| Kind 30009 / 30000 `a` requirements in 10222 | replaced by `access`            | old community definitions      | `src/lib/helpers/communityRelays.js`, `src/lib/stores/profile-list-access.svelte.js` |
| Kind 30312 / 30313 rooms                     | community calls are NIP-29 AV   | old meet links redirect        | `src/routes/[naddr=naddr]/+page.js`                                                  |
