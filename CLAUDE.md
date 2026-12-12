# Edufeed-App - Claude Code Context

## Project Overview

Edufeed-App (formerly ComCal / Communikey Calendar; the display name is deployment-configurable via `APP_NAME`, default `Edufeed`) is a decentralized social education platform built on the Nostr protocol using SvelteKit..

## Critical Architecture Rules

### 1. ALWAYS Use Applesauce for Nostr Operations

**NEVER use nostr-tools directly for relay communication!** nostr-tools `SimplePool` has incorrect message serialization.

```javascript
// ❌ WRONG - nostr-tools sends malformed requests
import { SimplePool } from 'nostr-tools';
const pool = new SimplePool();
pool.subscribeMany(relays, [filter], opts);
// Sends: ["REQ", "sub:1", [{...}]] - MALFORMED!

// ✅ CORRECT - one-shot "latest N" into the EventStore (lists, detail pages, stats, …)
import { fetchEvents } from '$lib/loaders/base.js';
fetchEvents(relays, { kinds: [30023], authors, limit: 50 }).subscribe(); // completes when the relays answer
fetchEvents(relays, filter, { cache: true }); // seed from the IDB cache too

// ✅ CORRECT - a scrolling feed: the applesauce v7 window loader behind createTimelineFeed
import { createTimelineFeed } from '$lib/loaders/timeline-feed.js';
const feed = createTimelineFeed({
  getRelays: getArticleRelays,
  getFilter: () => ({ kinds: [30023] }),
  pageSize: 20
});
feed.events$.subscribe(); // start; unsubscribing stops the REQs
feed.status$; // { pending, settled, exhausted } — spinners and "no more" only
feed.loadMore(); // one page further back
```

**Two request primitives, nothing else** (`src/lib/loaders/base.js`, `src/lib/loaders/timeline-feed.js`):

- `fetchEvents(relays, filters, { cache })` — one request through `timedPool`, optionally seeded from the IDB cache, events into the EventStore, observable completes. `limit` lives in the filter. `fetchOutbox(outboxMap$, filter)` is the same for an outbox map (relay → users; a relay is re-asked only for its added users). Domain loaders (`calendarLoader()`, `formResponseLoader(...)`, `reactionsLoaderForUrl(...)`, …) return this observable directly — there is no v6-style "loader function you call for the next page" any more.
- Variants of `fetchEvents` for data nothing on screen waits for: `{ background: true }` starts the relay request only once the page's own one-shots have ended, and `fetchEventsFromFirst(relays, filters)` (always background) asks the relays one after another and stops at the first that sends anything. Use them for contact lists (kind 3, ~50 KB each, the same list on every lookup relay): five relays at once for followers, "followed by" and new-follower checks were 110-170 MB per cold start (2026-12-11). A number is a `countEvents(relays, filter)` (NIP-45; not every relay answers, so keep a fallback) — never a download of the events to count them.
- `createTimelineFeed({ getRelays, getFilter, pageSize })` — the only surfaces that page (`/discover` articles/learning/boards, the dashboard relay feed). It starts a **zero-width** window at now; the SDK's prefetch keeps `pageSize` events buffered below it per relay, and `loadMore()` moves `since` to the page-th buffered event (never a time span: a dense relay would otherwise be paged sequentially before anything shows). Per-relay coverage, exhaustion, retry/backoff and reconciling relays/authors that arrive later live in the SDK; the page calls `feed.sync()` from an `$effect` tracking `$relayUpdateSignal` and `getCuratedCacheVersion()`. Requests bypass `timedPool` on purpose — v7 commits coverage only on completion and retries on error, and swallowing failures would read a dead relay as exhausted; a relay that sends events but never EOSE is cut `hangTimeout` (10 s) after its last event. A live leg keeps one `pool.subscription` open for events newer than the window (they show up through the models at once, store first; `status.newCount` counts them), and `feed.catchUp()` — run whenever the tab becomes visible again — extends `until` to now so the SDK fetches whatever that subscription missed. Never import the timeline loader from `applesauce-loaders/loaders` anywhere else.

`syncEvents(relays, filter)` is `fetchEvents(..., { cache: true })` by NIP-77 negentropy, for content several relays hold copies of (community content: five relays each sent the same 50 events per community, 11 MB of copies on a home page load). The cache fills the store first, then each relay sends only the events missing here; a relay without NIP-77 gets the plain request; per relay at most the filter's `limit` events and ten seconds. It costs main-thread time (one negotiation per relay and filter), so use it where the copies are, not everywhere.

**`timedPool` Wrapper**: `pool.request(relays, filters, { timeout: 10_000 }).pipe(catchError(() => EMPTY))` in `$lib/loaders/base.js`. v7's default completion (`completeAfterIdle`: 3 s grace after the first EOSE, 1.5 s idle, 15 s cap) covers healthy relays; the explicit timeout caps the all-relays-dead case and `catchError` turns a timeout or `RelayGroupError` into clean completion so one-shots can treat "done" uniformly.

### 2. Loader/Model Pattern (Essential)

Three-layer reactive data architecture:

**Loaders** - Fetch from network → populate EventStore
**Models** - Subscribe to EventStore → transform/filter data
**Components** - Use `$effect()` to combine loader + model subscriptions, returning a cleanup that unsubscribes both

**Models do NOT fetch events** — they only subscribe to what's already in EventStore.

Canonical implementation: `src/routes/discover/+page.svelte`.

### Reusable Hooks

Use `useProfileMap(getPubkeys)` from `src/lib/stores/profile-map.svelte.js` instead of manual `profileLoader` + `ProfileModel` subscriptions for batch profile loading.

Pair it with `useContentDeletions(getItems)` from `src/lib/stores/author-deletions.svelte.js` on any surface listing OTHER people's content: pass the events on screen (or models carrying theirs as `.event`). It asks which kind-5s name those events (`fetchDeletionsOf`: `#a` for a replaceable kind, `#e` otherwise), not for every deletion of their authors: an author can be a bulk importer (OERSI: 1594 deletion events of ~100 addresses each; the author-wide question downloaded 3.8 MB on every page load). Sharers (`_sharedBy`/`_allSharers`) and non-event items with a `pubkey` still go by author through `useAuthorDeletions(getPubkeys)`, which is for PEOPLE only. Nothing else fetches other people's kind-5s (`fetchUserDeletions` is calendar-only and self-only; `hydrateDeletions()` only replays what is already in IDB), so without it a deleted resource keeps rendering from a stale local copy and stays shareable. Feeding the eventStore is the whole contract (the DeleteManager drops deleted events from every `TimelineModel`).

**Gotcha:** When the pubkey source is a `$state.raw()` array, the getter won't re-run on content changes (only on reassignment). Use a trigger counter:

```javascript
let items = $state.raw([]);
let profileTrigger = $state(0);
const getProfiles = useProfileMap(() => {
  const _ = profileTrigger; // dependency
  return items.map((i) => i.pubkey);
});
// On reload: items = newItems; profileTrigger++;
```

### addressLoader Relay Configuration

**CRITICAL:** `createAddressLoader` requires `relays` in the address pointer, not just in loader config:

```javascript
// ❌ WRONG - addressLoader won't query any relays
addressLoader({ kind: 0, pubkey }).subscribe();

// ✅ CORRECT - Pass relays in address pointer
const relays = getAllLookupRelays();
addressLoader({ kind: 0, pubkey, relays }).subscribe();
```

The `lookupRelays` option in `createAddressLoader` config is a fallback; explicit `relays` in the address pointer takes precedence and ensures the loader knows where to query.

### 3. Deletion Filtering

```javascript
// ❌ WRONG - Returns all events (including deleted)
eventStore.timeline({ ids: [...] })

// ✅ CORRECT - Filters deleted events automatically
eventStore.model(TimelineModel, { ids: [...] })
```

### 4. Store First, Network Second

Render what the EventStore (or a local cache) already holds immediately; network answers only update it. One hanging relay (sends events, never EOSE) otherwise holds a page for the whole request timeout — even on back-navigation with every event already loaded.

- **Never gate rendering on a loader's `complete`** when data is already there: show spinners/skeletons only while there is nothing to show (`isLoading && items.length === 0`).
- **Replaceables (kind 0, 3, 10002, 30000, …): first answer wins.** `firstValueFrom(pool.request(...))`, not `lastValueFrom(...pipe(toArray()))`; a stale copy is replaced by the next background refresh. Fetch several in parallel (`Promise.all`), never one after another.
- **Lookups by id end when every id has answered** (`takeWhile(() => missing.size > 0, true)`), and skip ids `eventStore.getEvent()` already has.
- **Config-like lists resolved before content (curated/WoT authors, showcase sources) are cached stale-while-revalidate:** an old cache is served at once and refreshed in the background, never expired into a blocking fetch. The root layout's splash waits on curated authors (`curated-authors-service.svelte.js`), so any wait there blocks the whole app.

Waiting for all relays is only right when the answer needs every relay (NIP-50 search ranking, `/wiki/<topic>` disambiguation across authors) — and then through `timedPool`'s 10 s cap. Measure with Playwright: open page → navigate away → back; REQ frames (`framesent`) starting seconds after the back navigation reveal an upstream wait.

## Svelte 5 Critical Patterns

### IntersectionObserver: root is `<main>`, not the window

The page scrolls inside `<main>` (`overflow-y: auto`), not the window. An `IntersectionObserver` created with `root: null` is clipped by that container, so `rootMargin` never reaches below main's visible edge: nothing is pre-rendered and a sentinel only fires once it is literally on screen. Pass the nearest scrolling ancestor as `root` (see `scrollParentOf` in `DiscoverFeedGrid.svelte`). Same reason `window.scrollTo` is a no-op on these pages — scroll `<main>` or use `scrollIntoView()`.

### $state() vs Plain let

```javascript
// ❌ WRONG - INFINITE LOOP! $state inside $effect causes re-triggers
let subscription = $state(undefined);
$effect(() => {
  subscription?.unsubscribe();
  subscription = eventStore.timeline({...}).subscribe(); // Triggers re-run!
});

// ✅ CORRECT - Use plain let for subscriptions/timers/internal refs
/** @type {import('rxjs').Subscription | undefined} */
let subscription;
$effect(() => {
  subscription?.unsubscribe();
  subscription = eventStore.timeline({...}).subscribe();
  return () => subscription?.unsubscribe();
});
```

**Rule:** `$state()` = value triggers UI re-renders. Plain `let` = internal references.

### $derived() Must Be Pure

```javascript
// ❌ WRONG - Mutates in $derived
let sorted = $derived(items.sort());

// ✅ CORRECT - Creates new array
let sorted = $derived([...items].sort());
// or
let sorted = $derived(items.toSorted((a, b) => a.name.localeCompare(b.name)));
```

### $state.raw() for Event Arrays with Symbol Data

Svelte 5's `$state()` creates deep reactive proxies. This breaks `Set.prototype.has()` and other built-in methods when accessed through the proxy, because `this` becomes a Proxy instead of a real Set.

```javascript
// ❌ WRONG - Deep proxy breaks Symbol-based properties (e.g. getSeenRelays)
// Set.prototype.has() throws: "Method Set.prototype.has called on incompatible receiver"
let events = $state([]);

// ✅ CORRECT - Shallow reactivity preserves Symbol-based properties
// Use when arrays are always replaced entirely (not mutated in place)
let events = $state.raw([]);
```

**Safety net:** every event inserted into the shared EventStore gets its own prototype (`NOSTR_EVENT_PROTOTYPE` in `nostr-infrastructure.svelte.js`), which Svelte never deep-proxies — so an event that came through a loader or model cannot trigger `state_descriptors_fixed` even inside a deep `$state`. Only events read straight from a relay without the store (`pool.…request/subscription` in a component) are still plain objects; those surfaces must hold them in `$state.raw` (`state-raw-events.test.js` checks by name and by assigned value) — or better, route them through the store like everything else.

**When to use `$state.raw()`:**

- Arrays of Nostr events that carry Symbol-based metadata (relay provenance)
- Any array/object containing Sets, Maps, or other built-ins accessed via methods
- Data that is always replaced entirely (never `.push()` or mutated in place)
- Sets/Maps of relay URLs or pubkeys that effects diff against (see [Relays and authors that arrive after mount](#relays-and-authors-that-arrive-after-mount))

### Keyed {#each} over Tag-Derived Data Must Be Deduped

Values extracted from Nostr event tags are untrusted network input — a malformed event can repeat any tag, and a duplicate key in a keyed `{#each}` **crashes the whole page** (`each_key_duplicate`, thrown in production too). Run tag-derived arrays through `unique()` / `uniqueBy()` from `$lib/helpers/unique.js` before they feed a keyed block:

```javascript
// ❌ WRONG - a duplicated p-tag kills the page
const creators = $derived(event.tags.filter((t) => t[0] === 'p').map((t) => t[1]));
// {#each creators as pubkey (pubkey)}

// ✅ CORRECT - dedupe (and validate) at the data boundary
import { unique } from '$lib/helpers/unique.js';
const creators = $derived(unique(event.tags.filter((t) => t[0] === 'p').map((t) => t[1])));
```

Safe keys need no dedup: `event.id` (unique by construction, EventStore dedupes) and loop `index`. As a last line of defense, the route-level `<svelte:boundary>` in `src/routes/+layout.svelte` catches any render error and shows `RenderErrorCard` instead of a dead page — do not remove it, and don't rely on it instead of deduping.

### Applesauce Functions That Mutate

Some applesauce-core functions use internal caching that causes `state_unsafe_mutation` errors in `$derived()`:

```javascript
// ❌ WRONG - getReplaceableAddress() caches internally
import { getReplaceableAddress } from 'applesauce-core/helpers';
const filtered = $derived.by(() => {
  return items.filter((item) => {
    const address = getReplaceableAddress(item.data); // MUTATION!
  });
});

// ✅ CORRECT - Use pure function
function getAddressableReference(event) {
  if (!event || event.kind < 30000 || event.kind >= 40000) return undefined;
  const dTag = event.tags?.find((t) => t[0] === 'd')?.[1] || '';
  return `${event.kind}:${event.pubkey}:${dTag}`;
}
```

### RxJS Subscription Variable Order

```javascript
// ❌ WRONG - "Cannot access 'sub' before initialization"
let sub = eventStore.replaceable({...}).subscribe((event) => {
  if (sub) sub.unsubscribe(); // sub not initialized yet!
});

// ✅ CORRECT - Declare first, then assign
/** @type {import('rxjs').Subscription | undefined} */
let sub;
sub = eventStore.replaceable({...}).subscribe((event) => {
  if (sub) sub.unsubscribe();
});
```

### Hooks Cannot Be Called from Async Handlers

```javascript
// ❌ WRONG - Causes "effect_orphan" error
async function handleClick() {
  const getProfile = useUserProfile(pubkey); // FAILS
}

// ✅ CORRECT - Call hooks during component initialization
// In template:
{@const getProfile = useUserProfile(pubkey)}
```

## Event Kinds

The complete list is `src/lib/protocol/kinds.js`: every kind the app reads or writes, with its spec and status (`nip`, `registered`, `draft`, `app`). `protocol-kinds.test.js` fails when code names a kind without an entry, when an entry is no longer used, or when a kind we call our own is taken upstream (`upstream-kinds.json`, refreshed by `scripts/update-upstream-kinds.mjs` from clones of nostr-protocol/registry-of-kinds and nostr-protocol/nips). Before picking a new kind number for something of our own, check both and prefer an existing kind. The tables below are a summary.

### Core Kinds

| Kind | NIP            | Description                                                                                     |
| ---- | -------------- | ----------------------------------------------------------------------------------------------- |
| 0    | NIP-01         | User profile (metadata)                                                                         |
| 1    | NIP-01         | Text note / post (`NoteCard`, `NoteCreateModal`)                                                |
| 3    | NIP-02         | Contact list                                                                                    |
| 5    | NIP-09         | Deletion event                                                                                  |
| 7    | NIP-25         | Reaction (also "waves": reactions targeting kind 0 profiles)                                    |
| 8    | NIP-58         | Badge award                                                                                     |
| 9    | —              | Chat message (with `#h` tag for community chat)                                                 |
| 11   | —              | Forum discussion (`ForumView`)                                                                  |
| 1111 | NIP-22         | Comment (uses `#A` tag for root scope)                                                          |
| 1068 | NIP-88         | Poll (`PollsView`)                                                                              |
| 1018 | NIP-88         | Poll response                                                                                   |
| 1059 | NIP-59/CORD-01 | Gift wrap (private DMs; see `dm-service.svelte.js`); also Concord streams (see Concord section) |
| 1069 | —              | Form response (membership application, encrypted)                                               |
| 3313 | CORD-05        | Concord direct invite (rumor)                                                                   |
| 9802 | NIP-84         | Highlight (social bookmarks)                                                                    |

### Replaceable / Parameterized Kinds

| Kind  | NIP        | Description                                                                                                                                           |
| ----- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10002 | NIP-65     | Relay list (read/write relays for outbox model)                                                                                                       |
| 10030 | NIP-51     | User emoji list (+ kind 30030 emoji packs)                                                                                                            |
| 10050 | NIP-17     | DM relay list (published as a default at signup, `DM_RELAYS` env)                                                                                     |
| 10063 | —          | Blossom server list (preferred file upload servers)                                                                                                   |
| 10222 | Communikey | Community definition                                                                                                                                  |
| 13302 | CORD       | Concord community list (self-encrypted; kind 13303 = invite list)                                                                                     |
| 30002 | NIP-51     | Relay set (user app relay overrides per category)                                                                                                     |
| 30009 | NIP-58     | Badge definition — **legacy access control**, read/delete only, no longer written                                                                     |
| 30023 | NIP-23     | Long-form article (`ArticlesView`, article editor)                                                                                                    |
| 30024 | NIP-23     | Article draft: same shape as 30023, unlisted preview page, `publishDraft` turns it into a 30023                                                       |
| 30040 | —          | Publication — create + view work; discover integration and relay support still pending                                                                |
| 30142 | AMB        | Educational resource (OER with SKOS metadata)                                                                                                         |
| 30146 | edufeed    | Learning module — a self-contained course (LiaScript or plain Markdown, `m` tag); Termi's Selbstlernmodul; spec: wiki article edufeed-learning-module |
| 30168 | —          | Form template (metadata/membership forms; responses are kind 1069)                                                                                    |
| 30222 | Communikey | Targeted publication — **read-only legacy**, no longer created. Old communities may still have these.                                                 |
| 30301 | —          | Kanban board                                                                                                                                          |
| 30302 | —          | Kanban card (config only)                                                                                                                             |
| 39004 | NIP-29     | LiveKit participants — relay-signed "who is in the call" of an AV group (see Groups relay below)                                                      |
| 39005 | NIP-29     | Group pinned events — relay mirror of the latest kind 9010 (`groups/pins.js` folds the 9010 if absent)                                                |
| 30818 | NIP-54     | Wiki article (`WikisView`, `/wiki/<topic>` route)                                                                                                     |
| 30000 | NIP-51     | Follow set (d="communities" for community membership; also community section profile lists)                                                           |
| 31922 | NIP-52     | Date-based calendar event                                                                                                                             |
| 31923 | NIP-52     | Time-based calendar event                                                                                                                             |
| 31924 | NIP-52     | Calendar collection                                                                                                                                   |
| 31925 | NIP-52     | Calendar RSVP                                                                                                                                         |
| 33301 | CORD-05    | Concord invite bundle                                                                                                                                 |
| 39701 | NIP-B0     | Web bookmark (social bookmarks)                                                                                                                       |
| 39737 | NIP-VOCAB  | SKOS ConceptScheme (vocabularies for resource forms; published from the `edufeed/vocabs` repo)                                                        |

### Regular Kinds

| Kind | NIP    | Description                                                                                                   |
| ---- | ------ | ------------------------------------------------------------------------------------------------------------- |
| 1063 | NIP-94 | File metadata — image license attestation; also NIP-DC webxdc discovery (`m application/x-webxdc`), see below |
| 8571 | —      | Kanban patch (config only)                                                                                    |
| 9010 | NIP-29 | `update-pin-list` — a moderator replaces the WHOLE pin list (`e` tags, none = clear); pins in `GroupChat`     |

## Media Attestations (kind 1063) & webxdc

Image license attestation and webxdc interactive resources are covered by the `kind-1063-media` skill (`.claude/skills/kind-1063-media/SKILL.md`) — load it before touching `LicensedImageInput`, `LicenseModal`, `ImageLicenseOverlay`, `image-license.js`, or `src/lib/webxdc/`.

## Communikey Protocol

This app implements the Communikey community specification. Use `/communikey` skill for protocol details.

**Core concepts:**

- **Communities = npubs** - Any keypair can become a community (kind 10222)
- **Membership via kind 30000 follow set** - d="communities", p-tags = community pubkeys
- **H-tag community targeting** - Events target communities via `["h", communityPubkey]` tags directly on the content event. Multiple h-tags for multi-community targeting. Kind 9 (chat) and 11 (forum) are always single-community exclusive.
- **Profile-list access control (new spec)** - Content sections in kind 10222 can reference `["a", "30000:pubkey:d-tag", relay]` profile lists to control who can publish. Enforced client-side via `useProfileListAccess` (`src/lib/stores/profile-list-access.svelte.js`) — replaced the old badge-based access control.
- **Enforced relays (new spec)** - `["r", "url", "enforced"]` relays guarantee only profile-list members' content is stored. Write side is implemented (`communityTagBuilder.js` writes the tag; `publish-service.js` always includes enforced relays when publishing to a community). Read-side content filtering is still deferred.
- **Kind 30222 (legacy)** - Old-spec targeted publications are still read for backward compat but no longer created. New content uses h-tags only.

**Key implementation files:**

- `src/lib/helpers/community.js` - Join/leave logic (uses actionRunner + follow set actions)
- `src/lib/helpers/communityRelays.js` - Canonical content type parser (`parseCommunityContentTypes`, `parseCommunityMetadata`), community relay helpers
- `src/lib/stores/joined-communities-list.svelte.js` - Membership hooks (kind 30000 follow set)
- `src/lib/loaders/community.js` - Community loaders
- `src/lib/loaders/targeted-publications.js` - Targeted publication loaders (read-only, legacy 30222)

**Deferred work:**

- Enforced relay content filtering (read side — trusting enforced relays instead of client-side author filtering)
- Kind 30222 read removal once enough time passed (kind 30009 badge definitions are likewise legacy: read/delete only)

## Concord Private Channels (CORD, Beta)

E2E-encrypted channels via `applesauce-concord`, behind the `CONCORD_ENABLED` feature flag (default off). Full rules, relay semantics, and the notification/read-state design live in the `concord` skill (`.claude/skills/concord/SKILL.md`) — load it for any Concord/CORD/kind-1059/Kanäle work. Three rules apply everywhere:

- All app access goes through `src/lib/concord/` (lint-enforced): never import `applesauce-concord` or `applesauce-core-concord` outside it.
- Concord code must never enter SSR chunks (dep tree has @noble/hashes v2 — see commit a9af9c87); the wrapper uses browser-guarded dynamic imports.
- Concord traffic never flows through the app's loaders or feed queries. Do not "fix" curated/WoT/gated modes by adding kind-1059 exclusions to feed code.

## Configuration

Runtime config loads from `/api/config` (sourced from `.env`) into `runtimeConfig` (`$lib/stores/config.svelte.js`). Wait for the `configReady` store before reading config at module load time.

Top-level shape:

- `appName` / `clientName` — branding (`APP_NAME`, `CLIENT_NAME` env; also drives kind 30002 d-tags — see User Relay Overrides)
- `appRelays.{calendar,communikey,educational,longform,kanban}` — per-content-type relays
- `fallbackRelays` — general-purpose, used when gated mode is OFF
- `feedRelays` / feed relay sources — dashboard feed picker (`FEED_RELAYS`, `FEED_RELAY_SOURCES` env: `config,custom,nip65,community`)
- `dmRelays` — NIP-17 DM relays (kind 10050) published as a default for new users at signup (`DM_RELAYS` env); falls back to `fallbackRelays` when unset. Use `getDefaultDmRelays()` from `relay-helper.js`.
- `profileSearchRelays` — NIP-50 capable relays for free-text profile search (`PROFILE_SEARCH_RELAYS` env, default Brainstorm's WoT-ranked `wss://tags.brainstorm.world/relay` + `wss://amb-relay.edufeed.org`, which finds new edufeed accounts Brainstorm hasn't indexed; `none` disables the remote leg). Read via `getProfileSearchRelays()`; never union with lookup/fallback relays (strfry rejects the `search` filter field). Consumed by `ContactSearchInput`'s `searchProfiles` mode (people pickers incl. `AddProfileRow` for NIP-51 lists) and the impersonation warning. `profileSearchObserver` (`PROFILE_SEARCH_OBSERVER`, npub/hex) is appended as `observer:<hex>` only on relays whose NIP-11 advertises the extension (`getSearchExtensions()` in `relay-search-extensions.js`, which reads both `limitation.search_extensions` and vespa-relay's `nip50` list); without an observer, relays advertising `include` get `include:spam` so vespa-relay's lens gate never refuses the search.
- `appHandlers.{enabled,relays}` — NIP-89 handler discovery (`APP_HANDLERS_ENABLED`, `APP_HANDLER_RELAYS`; default on, well-known handler relays; `none` = no relays). Event kinds without a dedicated view render through `GenericEventView` (author strip, title from `title`/`name`/`subject`/`alt`, content, reactions, NIP-22 comments) on all three detail routes, plus `AppHandlerList`: kind 31989 recommendations by the user + follows first, then a direct kind 31990 `#k` query (`loaders/app-handlers.js`, pure parsing in `helpers/nip89.js`). Read relays via `getAppHandlerRelays()`; deliberately NOT tied to gated mode — it is a deployment switch (laoc, 2026-10-09).
- `trustAssertions.{relays,providers}` — NIP-85 kind 30382 scores (`TRUST_ASSERTION_RELAYS`, `TRUST_ASSERTION_PROVIDERS`; default Brainstorm scores relay + house key, `none` = off). `useTrustScores(getPubkeys)` (`src/lib/stores/trust-scores.svelte.js`, backed by `loaders/trust-assertions.js`, ask-once per pubkey) returns a reactive `Map<pubkey, {rank,hops,followers,muters,reporters}>`. Used to ORDER and BADGE people-picker rows — never to hide anyone: accounts new to Nostr have no score from any provider.
- `discover.contentTypes` — `/discover` tabs a deployment offers (`DISCOVER_CONTENT_TYPES`, subset of `events,learning,articles,boards,communities,people`, default all). Parsed and derived by `$lib/helpers/discover-content-types.js`: the "All" tab is never configured, it appears when ≥2 feed types (events/learning/articles/boards) are enabled and merges exactly those. Disabled types are neither loaded nor linked to (landing badges, dashboard/sidebar CTAs check `isDiscoverTypeEnabled`).
- `blockedPubkeys` / `calendarHiddenPubkeys` — deployment pubkey lists (`BLOCKED_PUBKEYS`, `CALENDAR_HIDDEN_PUBKEYS`; entries are npub, hex or the naddr of a NIP-51 kind 30000 list, resolved by `services/pubkey-lists.svelte.js` with a localStorage stale-while-revalidate copy). Blocked authors fail the shared EventStore's `verifyEvent` (`blocked-authors.svelte.js`), so nothing of theirs reaches any model, feed, preview, community list or the cache — the one gate for an operator-level block. Hidden calendar sources (`calendar-sources.svelte.js`: the list only — a NIP-24 `bot: true` profile does not hide by itself; OER World Map is a bot and wanted, the Bildungsserver/EvBildung mirrors from `nostr-source-crawlers` are listed) are dropped from the global calendar, /discover events and the landing panel unless the per-device `appSettings.showHiddenCalendarSources` is on (`HiddenSourcesToggle`: an inline `link` fragment inside the "· N Events" / "N Ergebnisse" count lines — deliberately not a `btn` in the filter chrome, whose width must not jump with the count); community calendars are never filtered.
- `gatedMode.{default,force}` — gated mode defaults / lockout
- `curatedMode` — curated authors (`CURATED_PUBKEYS_SETS`, `CURATED_PUBKEYS`, per-category overrides)
- `wotMode.{enabled,includeUserFollows,calendar,communikey,educational,longform,kanban}` — WoT config
- `blossom.{maxFileSize,publicServers,gated,eligibleDomains}` — uploads: `defaultBlossomServers` (`DEFAULT_BLOSSOM_SERVERS`) are the deployment's own servers, `publicServers` (`PUBLIC_BLOSSOM_SERVERS`) where non-eligible accounts upload; `gated`/`eligibleDomains` derive from the server-only `BLOSSOM_ELIGIBLE_PUBKEYS` / `BLOSSOM_ELIGIBLE_NIP05_DOMAINS` (mirror of blossom-server's `requirePubkeyInRule` rules). The server enforces; the app predicts via `/api/blossom/eligible` (`$lib/server/blossom-eligibility.js`), orders upload targets (`getBlossomUploadServers`), falls back on a 401/403 (`uploadWithFallback`) and nudges through Termi (`blossomUpgrade`/`blossomPublic`).
- `ui.{defaultLightTheme,defaultDarkTheme}` — theme defaults (dark is inert)
- `privacy.enabled` — whether `/privacy` exists: `PRIVACY_POLICY_PATH` names a Markdown file (relative to the working directory; the image ships the edufeed.org text as `legal/privacy-policy.de.md`) rendered server-side by `src/lib/server/privacy-policy.js` through `sanitizeServerHtml`, re-read on mtime change. Unset = 404 and the "Datenschutz" links (landing footer, account menu, mobile menu) stay hidden. Keep the text in step with what the code actually contacts — it is a legal statement, not documentation.
- `help.url` — user-guide target of the "Hilfe" links (account menu, Termi "Wie fange ich an?" chip, landing footer; `HELP_URL` env, default `/wiki/edufeed-erste-schritte`, `none` hides them). Render via `helpLinkAttrs()` from `$lib/helpers/help-link.js`; the article itself lives in the edufeed/wikis repo.
- `termi.{enabled,embed,llm}` — Termi assistant, booleans only (`TERMI_AI_ENABLED`, default off = the old canned Termi). Router: `/api/termi` ranks skills from `helpers/termi-skills.js` via the homelab embedding service (`TERMI_EMBED_URL`, `TERMI_EMBED_API_KEY`), keyword fallback on any non-200; open to anonymous users, per-IP in-memory limit. Content questions fall through the router (no navigate/create/help full-phrase match), then tier 2 when eligible else tier 1. Two tiers answer them, both over nope-mcp's knowledge tools (tier 2 has seven: `search_content`, `search_resources`, `search_events`, `search_passages`, `find_community`, `find_people`, `get_content`; tier 1 uses `search_content`, `search_events`, `search_passages`, `find_community`, `find_people` — `src/lib/server/termi/knowledge-tools.js`/`tools.js`), queried on `TERMI_SEARCH_RELAYS` (comma list of short names, default `amb-relay,oersi,sodix`): tier 1 `/api/termi/search`, no LLM, open to anonymous users, its own per-IP limit (30/min) plus a global one (100/min); tier 2 the `/api/termi/chat` task `ask` (AI SDK v7 `streamText`, `createOpenAI(...).chat(model)` — SAIA has no `/responses`) on SAIA/GWDG open-weight models (`TERMI_LLM_BASE_URL`, `TERMI_LLM_API_KEY`, `TERMI_LLM_MODEL`, default `glm-5.3` per the 2026-11-07 evaluation; `gpt-*`/`o*`/`claude-*` ids are refused as SAIA models; Anthropic is its own opt-in service, see **Model choice** below), NIP-98 auth, only for pubkeys listed by a `TERMI_ELIGIBLE_NIP05_DOMAINS` directory (unset = assistant off), per-step quota per pubkey + global monthly counter (`TERMI_QUOTA_DAILY`/`TERMI_QUOTA_MONTHLY`, default 40/2800, persisted in `TERMI_STATE_DIR` — mount it, otherwise the monthly counter restarts on every deploy), tool allowlist per task (`TERMI_TASKS` in `src/lib/server/termi/tasks.js`, which also composes the `ask` system prompt from named sections plus each tool's `promptHint`, and gives `maxSteps`/`stopWhen` to the route instead of a hard-coded step cap). The client-side tool table is `src/lib/termi/tool-registry.js` (`kind`/`persist`/`promptHint`/`toActions` per tool, isomorphic — no Svelte/server imports), drift-tested against `buildTermiTools` so server and window never disagree on the tool set. The window's state is a `termi-conversation.svelte.js` controller holding one ordered `turns` list projected from the AI-SDK `Chat` (still tier-2's source of truth) plus local tier-1/import turns, with retry functions and attached `File`s in a side map keyed by turn id and `artifacts.draftNaddr` carrying the LiaScript draft. `AnswerBubble.svelte` renders every turn, tier 1 and tier 2 alike — there is only the one render path now. Per-turn buttons (copy/download/article/LiaScript, plus `show_pages`) follow the `answer-actions.js` contract (`AnswerAction {id,label,when,run}`, busy/failed state kept per turn id); `show_pages` buttons are built from the registry's `toActions`. `import-controller.svelte.js` owns the drop/attach → extract → publish lifecycle the window used to inline. `src/lib/server/nopeMcpClient.js` speaks MCP revision 2026-07-28: one standalone POST per tool call (protocol version and client info in `params._meta`, matching `MCP-Protocol-Version`/`Mcp-Method`/`Mcp-Name` headers), no handshake and no session, so parallel calls need nothing shared — it needs nope-mcp ≥ 0.8.0 and mem-mcp ≥ 3.0.0 (an older server answers 404/400). Document answers (a leading `# ` heading or ≥ 250 words, `assistant/document-export.js`) get copy / .md download / article draft (`/create/article?prefill=termi`) with a generated Quellen-und-Lizenzen section. LiaScript: the official player loads a course straight from Nostr (`https://liascript.github.io/course/?nostr:<naddr>`, the naddr's relay hints are queried — `liascriptCourseUrl` in `document-export.js`; URL data URIs are dead, GitHub Pages rejects URLs > ~8 KB). `ArticleView` (30023/30024) links its own naddr (first longform relay as hint when no seen relay is known); a Termi document's "Als LiaScript-Kurs öffnen" first saves it as the user's unlisted draft (kind 30024, `createArticle(…, { draft: true })`), then opens that naddr; and the `ask` prompt writes LiaScript quizzes only when a course is explicitly asked for, leaving `author:` empty for the export to fill with the user's name; HTML comments never show in a bubble; privacy §6 lists LiaScript.github.io. The composer is a multiline textarea (Enter sends, Shift+Enter breaks the line, grows to 5 lines); replies render text above cards, folded to 3 ("N weitere anzeigen") in the popover, and the manual expanded panel is `w-[min(560px,100vw)]` with a container-query 2-column card grid — nothing auto-expands. Tier 2 also has `show_pages({ids})`: one allowlisted tool for "where is my X" questions, the task's `stopWhen` (`stopAfterActionStep` in `tasks.js`, entry `{ tool: 'show_pages', unlessKnowledge: true }`) ends the run after that step unless the same step also searched, ids are validated against the navigate/create skill enum and rendered as the existing action buttons (no href crosses the wire). Dropping or picking a file (eligible, logged-in users only — same NIP-05 gate as chat) turns it into calendar events: the browser extracts text client-side (`src/lib/helpers/calendar-import/` — text/HTML as-is, PDF via the app's pdfjs, docx/xlsx/odt/ods via a native zip reader with a 20 MB inflate cap, capped at 60k chars), the file becomes an attachment chip above the composer that names the GWDG/SAIA recipient, and pressing Send is the consent (the typed text becomes the user bubble and travels as `instruction`, ≤ 500 chars; nothing is sent before), then `/api/termi/extract` (NIP-98 + the same eligibility/quota guards as chat, shared via `authorizeTermiRequest` in `src/lib/server/termi/authorize.js`, one quota step) runs a structured `generateText` call with a plain-JSON retry and never logs the text. The result renders as `ImportPreviewCard` (public-visibility notice, header checkbox, descriptions off by default, already-published rows detected via `eventStore.getReplaceable` and skipped), and ticked rows publish sequentially through `calendarActions.createEvent(formData, [], null, { dTag, awaitPublish: true })`. Conversation history is chat-bot-compatible: kind 30078, d-tag `edufeed.chat.conv.<uuid>`, NIP-44-encrypted to self, synced to the user's own NIP-65 write relays only (fallback relays when the user has no 10002 list) with a 28 KB byte cap before saving; a local copy lives in `localStorage` for signed-in users and `sessionStorage` for anonymous ones, and `termi.conversations.*` is removed on logout. The privacy section renders only with the flag on (`<!-- if:termi -->` markers in the policy file). Specs: `docs/superpowers/specs/2026-11-06-termi-assistant-design.md` (router + chat + NIP-05 gate), `docs/superpowers/specs/2026-11-07-termi-knowledge-assistant-design.md` (tier 1 content search + privacy), `docs/superpowers/specs/2026-11-09-termi-ux-round-design.md` (composer, folded cards, show_pages, file import, history). Regression gate: `scripts/termi-eval-ask.js --tier1 --out results.json --baseline scripts/fixtures/termi-baseline.json --min-hit-rate <rate>` runs the fixtures, writes JSON results to `--out`, diffs against the baseline (regressions first) and exits non-zero below the threshold — a 429 (quota/busy) counts as `notRun`, never a miss; `--strict` also fails a case that exceeds its fixture's `maxSteps`/`maxMs`; `--help` prints usage. A second task, `lesson`, plans a teaching series with the teacher through seven confirmed phases (Rahmen, Kompetenzen, Didaktik, Stundenplan, Ausarbeitung, Schülermaterial, Veröffentlichen), each written by the model with the action tools `propose_options` (chips/tick-list choices) and `lesson_state` (a patch to the conversation-level phase state, `src/lib/termi/lesson-state.js`, sent back on every request and rendered into the prompt as one "Stand" line). Curriculum grounding comes from two MEM-MCP wrapper tools (`find_curriculum`, `curriculum_competences`, `src/lib/server/termi/curriculum-tools.js`) over `MEM_MCP_URL` (default `https://mcp.mem.edufeed.org/mcp`, `none` turns MEM off and the prompt falls back to asking the teacher for her own learning goals instead of inventing competences). Lesson parts save as NIP-37 draft wraps (kind 31234, NIP-44-encrypted to self, `k` = 30023) while planning — nothing readable sits on relays before phase 7 — and a LiaScript preview of an unpublished part needs an explicit warning before it writes a plaintext kind 30024. Phase 7 publishes the series as a kind 30040 publication of type `lesson-series` with ordered `a`-tag parts and, when "Als Lernressource auffindbar machen" stays on, a describing kind 30142 (`id` = the publication's own `nostr:naddr`, plus an `a` tag back with marker `id`). The eval's `q20` family (`scripts/fixtures/termi-questions.json`, `task: 'lesson'`, a `lesson` phase-state field per fixture) is the lesson task's regression gate and the model-comparison benchmark (`scripts/termi-eval-models.sh`, `docs/guides/termi-model-evaluation.md`); run a subset with `--only q20,q20-b,…`, and a fixture whose dev-server precondition the harness cannot set up itself (e.g. `q20-b-nomem` needs `MEM_MCP_URL=none`) carries `requires` and is skipped unless `--assume <requires>` matches. **Werkbank** — a third layout mode of `TermiChatWindow.svelte` (not a route; `termiLauncher.workbench`), entered automatically for a lesson conversation or a document answer; components in `src/lib/components/assistant/werkbank/`, all loaded through `lazyComponent`: `WerkbankRail` (steps + parts, a `BottomSheet` on phone/tablet), `WerkbankStep` (the planning step as an editable form; Didaktik is read-only), `WerkbankDoc` (the open part, changed blocks highlighted, `Text | Kurs` switch), `LiaFrame` (course view), `part-title.js`. Pure logic lives in `src/lib/termi/werkbank.js` (`partsOf`/`partLines` — `conv.parts` is derived from the turns' `<!-- termi:part -->` markers, latest text wins, plus the `document` key for an `ask` document —, `blocksOf`/`changedBlocks`, `railRows`, `nextPartKey`, `isDraft`/`draftSummary`, `foundCompetences`, `createRun`, `activityOf`). "Alle Teile schreiben" is `createRun`: one request per part ("Schreibe jetzt <Teil>." is defined in the lesson prompt), pause lets the running part finish, typed messages queue and go out between parts, a part still `next()` after its write ends the run as failed. `focus` (the open part's `{key, text}`) travels in the body of both tasks; the server validates it (`PART_KEY`, text capped) and `renderFocus` puts it into the prompt as content, not instructions. Saving is automatic whenever the chat is idle — between a run's parts, after any answer, and when the Werkbank opens a conversation with unsaved parts — one pass at a time, never over a later answer still in its unloaded wrap (kind 31234, listed in `NIP46_SIGNED_KINDS`; a failed save shows a line with "Erneut speichern"); opening loads the desk part's stub turn first, then the rest two at a time. A key a later answer writes again (`supersededIn`) loses its stale wrap in the stored record: another title keeps the earlier text in full, a revision under the same title is cut to a stub nothing loads. Drafts (`isDraft`/`draftSummary`) form the "Entwürfe" group of the conversation list and `DashboardDrafts` (in Meine Inhalte via `DashboardYourContent`); `?termi=<id>` and `termiLauncher.openDraft(id)` open one; the history caps never drop a draft. `LiaFrame` embeds `https://liascript.github.io/course/` with `sandbox="allow-scripts allow-same-origin"` and answers the player's request/reply postMessage for the course text (`playerMarkdown` normalises it) only when `e.origin` is the player and `e.source` is the frame. `mergeLessonState` merges `plan` rows by `n`: a patch row without a valid `n` is dropped against an existing plan, so a patch cannot shorten the plan. Layout: three columns from `lg`, rail as a sheet below it, the chat column doubles as a sheet and a Termi bar opens it below `md`. The `/c` guard waits for `accountsRestored` (accounts store) before redirecting — an app-wide fix that came with this work. Dev quota: a six-lesson series costs roughly 40–50 quota steps, so dev servers run with `TERMI_QUOTA_DAILY` raised. For debugging real sessions on a dev box, `TERMI_TRANSCRIPT_DIR` (dev only, never in production — it writes user text) makes the chat route append every streamed exchange as one JSON line (`src/lib/server/termi/transcript.js`); `node scripts/termi-transcript.js <dir> [--last N] [--task lesson] [--json]` prints them, and `--json` output turns straight into eval fixtures (`history` + `lesson`). Keep the dir under `scratch/` (or outside the repo): `vite.config.js` excludes `scratch/`, `shots/` and `screenshots/` from the watcher because a runtime write anywhere else in the repo makes Vite full-reload the open page — silently, without a "page reload" log line — the moment the answer ends. **Feedback round 2026-11-12:** answers may carry Markdown links, but a link stays clickable only when its target came from a tool result of the same conversation (`allowedLinks`: in-app `href`s plus the external `sourceUrl`/`licenseUrl` the cards link); everything else renders as its text. `src/lib/termi/links.js` (host-free) enforces it in three forms from one `linkKit(turns, origin)`: `ok` is the renderer's check (the display backstop), `safe` rewrites text that renders in the window, `exported` rewrites text that leaves the app (absolute URLs). The rewrite is lexer-driven: kept links are re-emitted in one canonical form `[text](url)`, images never survive, reference definitions are dropped, an absolute link to this app becomes its in-app path, every `<` that is not code, an attribute-free tag from a fixed allowlist or a kept comment becomes `&lt;`, comments survive only as Termi part markers or a LiaScript header reduced to the safe keys (author, email, version, language, narrator, comment, mode, dark, date, title, tags) — an unrewritable input falls back to escaping every bracket. The prompt asks for links with the exact `href` from the tool result (a document that leaves the app: the external `sourceUrl`, else no link). A message starting with `Feedback:` is development-only (needs `TERMI_TRANSCRIPT_DIR`): the chat route appends it to `feedback-<day>.jsonl` beside the transcripts and answers a short thanks without a model call or quota step; with the dir unset it goes to the model as any message. Every tier-2 answer carries the id of the model that wrote it (`messageMetadata.model`, stored on the turn, shown as a muted line under the answer) and every transcript row has `model`. `search_content` takes `community` (hex pubkey from `find_community`; anything else is ignored): the tool merges "shared into the community" with "posted by the community's own key" (the `authors` leg) because the two return different sets, and `community` wins over `authors`. A zero-hit search with a filter returns a `note` for the model only: retry exactly once, in one step, with related terms, then say nothing was found there and offer the unfiltered search. `get_content({naddr})` looks up a pasted address (mapped from nope-mcp's `get_resource` shape). With the AI flag on, an eligible user's chip question ("Finde Material zu …") goes through the model and searches instead of the canned "open Entdecken" answer; everyone else gets tier 1 with the real query; turns the model never saw (canned, router, tier 1) are passed to it as plain prior messages (`src/lib/termi/prior-turns.js`, titles of hits included) so a follow-up keeps its topic. After a reload Termi opens a NEW chat (earlier chats and drafts stay in the list; `?termi=<id>`, the Entwürfe list and `openDraft` still open a draft on purpose); closing and reopening the window within one page session returns to the same chat and to the Werkbank if it was open (`termiLauncher.lastId`/`lastWorkbench`, per account). A running answer shows one busy line (`src/lib/termi/busy.js`: material / curriculum / people / writing, from the latest running tool call; the Werkbank shows its own activity line instead). Host boundary: `src/lib/termi/host.js` names what a host app provides (`navigate`, `actions()` in the WebMCP tool shape — no browser bridge yet) and `src/lib/__tests__/termi-host-boundary.test.js` pins the host-free files (direct imports only: no `$lib/helpers`, stores or components outside the pinned list) — new pure Termi logic goes to `src/lib/termi/`, not into components or `$lib/helpers`, so another Nostr host (extension, WordPress plugin) can reuse it later. An upstream failure is logged as status plus the provider's error type/code; its message only with `TERMI_TRANSCRIPT_DIR` set (it may quote user input). Regression fixtures from the real chats of that day: `q24`–`q27` (`scripts/fixtures/termi-questions.json`). **Model choice (2026-11-13):** model ids are `<service>:<model>` (`saia:glm-5.3`, `anthropic:claude-sonnet-5-5`; parser `src/lib/termi/model-id.js`, host-free; server catalog `src/lib/server/termi/models.js`). `TERMI_LLM_MODELS` (comma list of SAIA models, first = default, order = fallback order; unset = the single `TERMI_LLM_MODEL`) — a new SAIA model goes on it only after the eval. Outside GWDG: `TERMI_EXTERNAL_PUBKEYS` (access list: npub / hex / `naddr` of a kind-30000 profile list, `external-access.js`), `TERMI_EXTERNAL_MODELS`, `TERMI_ANTHROPIC_API_KEY`; only listed accounts, only when the user picked an Anthropic model by hand and confirmed the dialog on the device — the server refuses everyone else with 403. Its own quota `TERMI_EXTERNAL_QUOTA_DAILY`/`_MONTHLY` (default 20/600) beside the SAIA one (40/2800). What goes to Anthropic: the whole conversation of that chat, attached files' text in the lesson planner, the search results; file import of calendar events always stays on the default SAIA model. History sent to any model is text plus tool calls/results only (`src/lib/termi/compact-history.js` drops thinking and other provider parts). Fallback (`fallback-model.js`) works inside SAIA only: a model that is overloaded or has not started is replaced by the next one before anything is shown; start cut 30 s (`ask`) / 90 s (`lesson`) while another model can take over, 90 s / 150 s for the last one; a failed model is skipped for 90 s; each failed try costs one quota step; an Anthropic choice has no fallback in either direction. Endpoints: unsigned `GET /api/termi/models` (SAIA models with name and state ready/busy/down from SAIA's `/v1/models`, cached about a minute, no user data sent) and signed `POST /api/termi/models` (adds the outside group and its remaining quota for listed accounts). Client: `src/lib/termi/model-choice.js` plus `ModelButton.svelte` under the textarea, the wait card, the stop button and one queued message; the choice lives per device in `localStorage` (`termi.model` + the confirm flag). Every answer turn stores `model` and, when another model answered, `fallback`; both show under the answer. `TERMI_LLM_PROVIDER` no longer exists; `TERMI_TRANSCRIPT_DIR` no longer keeps a stopped request alive. **Level, grade and type words stay in the query (2026-11-20):** nope-mcp reads "Klasse 7", "Grundschule", "Studierende" or "Arbeitsblatt" itself, prefers material of that level or type, and the relays return only hits that fit the question (NIP-50 `fit:only`; wiki `edufeed-nip50-search`). So neither tier strips such words and there is no audience parameter: an earlier one (2026-11-15) cut the qualifier from the query and sent `audience` instead, which nope-mcp never implemented, so the level was lost. A `search_content` answer can be empty when nothing fits; nope-mcp's `lessFitting: true` returns what was held back, and Termi offers that on request, never unasked: tier 1 adds the button "Weniger passende Treffer anzeigen" to a reply without material (`contentReply` in `termi-conversation.svelte.js`; the button runs `/api/termi/search` with `lessFitting: true`, which asks only the content search), tier 2 has `lessFitting` on `search_content` and an empty unfiltered search carries a note telling the model to offer it and to search with it only when the person wants it. `toResult` keeps nope-mcp's list order (each score capped at the one before): its legs' scores are not comparable and a re-sort put off-topic hits first. **Capability cards and tour (2026-11-15):** the empty chat shows what this account can do (`CapabilityCards.svelte`; `capabilityCards()` in `src/lib/termi/capabilities.js`: `material` for everyone, `lesson` and `import` for eligible accounts, otherwise one locked `more` card that opens login or the address application; `useTermiCapabilities` probes eligibility and a failed probe shows the locked card). While the cards show, only the "Wie fange ich an?" chip remains. `WhatsNewModal` (`components/shared/`, ModalManager type `whatsNew`) is a generic step tour: the caller passes `steps` and one `Scene` component. `TermiAssistant.svelte` opens it once per device and announcement (`localStorage` `whatsNew.seen`, list `ANNOUNCEMENTS`; a new announcement is one more entry) for signed-in users, once eligibility has settled and nothing else is open. `TermiTourScene` draws the steps from the window's own look, no screenshots; step 1 runs the real tier-1 search and links the hits. "Try it now" starts that ability in a new chat through `termiLauncher.pendingStart` (`material` prefills the input, `lesson` sends the planner question, `import` opens the file picker). **Full view (2026-11-18):** a fourth layout of `TermiChatWindow` for a long plain chat (`termiLauncher.full`, kept across close so the next open of the page session returns to it): from `lg` the window fills the screen with `ConversationList` as a permanent left column and everything under the header in one centred 52rem column (padding on `.termi-full`'s children, so the scrollbar stays at the window edge); below `lg` it is the side panel. The `termi-full` header button appears in the side panel, Escape steps back to the side panel, cards run up to three across (container query in `ItemCards`) and are not folded, and an in-app link opens in a new tab because the page is covered. The Werkbank wins over it. **Answer feedback (2026-11-19):** thumbs under every rateable answer (`isRateable` in `src/lib/termi/feedback.js`: a model answer or a tier-1 search answer, zero hits or a failed search included; never canned/router/import/error turns), on only when `TERMI_FEEDBACK_NPUB` (npub or hex of the support account → `runtimeConfig.termi.feedbackPubkey`) is valid AND `DM_RELAYS` is set. A rating is one NIP-17 gift wrap from the browser to that pubkey (`assistant/feedback-send.js`), published to `runtimeConfig.dmRelays` only — never `getDefaultDmRelays()`, never a fallback relay, no kind 10050 lookup, no copy to the sender, NIP-40 expiry 90 days; there is no server endpoint and no store. Thumbs up sends metadata at once with a one-time key; thumbs down opens `FeedbackModal.svelte` (reason, comment ≤ 1000 chars, unticked "Unterhaltung mitsenden" and "Mit meinem Namen senden"). `buildFeedbackBody` writes a German header plus one fenced JSON object in the eval-fixture shape (`text`, `history`, `lesson` only with the conversation tick; plain text and hit titles, no tool results, no import turns, ≤ 20 000 bytes with `truncated`); lesson address fields are always stripped; an unnamed body carries no `naddr1…`/`npub1…`/`nprofile1…`/`nevent1…` token (they name an account) and no `answerId` (it would tie it to a named rating of the same answer). When the cap bites, history goes first, then the lesson state, then the answer, then the question. A named send uses the account's signer and fails in the open dialog when the signer fails — never a silent unnamed send. The two actions (`feedback_up`/`feedback_down` in `answer-actions.js`) reach the window through `ctx.feedback`; `AnswerAction.run` gets the pre-click state as its third argument. Privacy §7 describes it (consent, Art. 6(1)(a)); change the text with the payload. Spec: `docs/superpowers/specs/2026-11-18-termi-feedback-design.md`. Rollout checklist for all Termi settings (which deployments, order, checks after deploy): `docs/guides/termi-rollout.md` — keep it in step when a Termi variable is added.
- `educational` — search debounce, vocabulary choices, `schemeNaddrs` (kind 39737 ConceptScheme naddrs from `SCHEME_NADDR_*` env vars)
- `npubLogin.enabled` / `googleLogin.{enabled,centralUrl,operatorUrls}` — login methods (`NPUB_LOGIN_ENABLED`, `GOOGLE_LOGIN_ENABLED`, `POMEGRANATE_CENTRAL_URL`, `POMEGRANATE_OPERATOR_URLS`); Google = Pomegranate/promenade FROST bunker, accounts tagged via `account.metadata.pomegranateCentral`
- Whitelabel: `APP_LOGO`, hero images (`LANDING_HERO_IMAGE`, `DISCOVER_HERO_IMAGE`), favicons, imprint vars

### Server API Endpoints

Besides `/api/config`, the app has server-side proxy endpoints (all optional, 503/hidden when their env is unset):

- `/api/enrich` — URL → form-prefill metadata via the deployed nope-mcp server (formerly amb-mcp; `NOPE_MCP_URL`, Keycloak client-credentials auth via `NOPE_MCP_TOKEN_URL`/`NOPE_MCP_CLIENT_ID`/`NOPE_MCP_CLIENT_SECRET`; legacy `AMB_MCP_*` names still read as a fallback)
- `/api/oer` — OER media-library image search proxy (`OER_PROXY_URL`)
- `/api/metaclean` — metadata-cleaner proxy for the pre-upload review step in `LicensedFileInput`/`LicensedImageInput` (`METADATA_CLEANER_URL`)
- `/api/curricula` — Lehrplan-ontology SPARQL cascade for the curriculum picker (`SPARQL_ENDPOINT_URL`)
- `/api/blossom/eligible` — `?pubkey=<hex|npub>` → `{eligible: true|false|null, gated}` (`null` = a NIP-05 directory could not be loaded yet; the client keeps "unknown" and retries), CORS-open prediction of the closed Blossom server's upload policy (no env = gate off, everyone eligible)
- `/api/blossom/profile-image` — `POST` raw image bytes + NIP-98 (payload = SHA-256 of the bytes) → blob descriptor. Stores avatars/banners of not-yet-eligible accounts on the deployment's Blossom server under an app key (`PROFILE_IMAGE_UPLOAD_NSEC`; unset = 503 and the client keeps the public-server path). Client entry point: `uploadProfileImage()` in `$lib/helpers/profile-image-upload.js`, used by `AvatarUploader`/`BannerUploader` via `uploadAndFindLicense(file, { profileImage: true })`. Every upload logs one JSON line (`profile-image-upload`: user pubkey, blob hash) — the only link between the blob and the account; set `PROFILE_IMAGE_UPLOAD_LOG` to a file on a volume so it survives redeploys
- `/api/nip05` — membership/handle admin proxy to the standalone nip-05-service (`NIP05_SERVICE_URL`, `NIP05_SERVICE_API_KEY`, allowlist `MEMBERSHIP_ADMIN_PUBKEYS`; feature flag `MEMBERSHIP_ENABLED`)

### Gated Mode

Gated mode controls content sources for institutional/controlled deployments:

- **OFF** (default): app-specific relays + fallback relays (normal Nostr)
- **ON**: ONLY app-specific relays (curated experience)

Env vars: `GATED_MODE_DEFAULT`, `GATED_MODE_FORCE` (when true, users cannot toggle off). Toggle in `/settings`; page reloads on change.

Use the relay-helper functions (`getCalendarRelays`, `getEducationalRelays`, `getCommunikeyRelays`, `getArticleRelays`, `getKanbanRelays`) from `$lib/helpers/relay-helper.js` — they automatically respect gated mode + user overrides. Never read `runtimeConfig.appRelays.*` directly.

### WoT Content Filtering

WoT (Web of Trust) extends curated mode by using anchor pubkeys' follow graphs to build the allowed authors list.

**Effective Authors = Curated ∪ WoT Anchors ∪ WoT Follows (anchors' kind 3) ∪ User Follows**

Disabled by default. Unioned with curated in the same `getCuratedAuthors()` call — no separate API. Social content (reactions, comments, chat) is not filtered. Per-category anchors completely replace global anchors for that category.

**Env vars:** `WOT_ENABLED`, `WOT_INCLUDE_USER_FOLLOWS`, `WOT_ANCHOR_PUBKEYS` (global, hex or npub, comma-separated), plus per-category overrides `WOT_ANCHOR_PUBKEYS_{CALENDAR,COMMUNIKEY,EDUCATIONAL,LONGFORM,KANBAN}`.

**Key file:** `src/lib/services/curated-authors-service.svelte.js` (unified curated + WoT). User-follows lifecycle in `src/lib/stores/accounts.svelte.js`.

## Publishing & Relay Management

### App-Specific Relays

| Category    | Env Variable             | Event Kinds                |
| ----------- | ------------------------ | -------------------------- |
| calendar    | `CALENDAR_RELAYS`        | 31922, 31923, 31924, 31925 |
| communikey  | `COMMUNIKEY_RELAYS`      | 10222, 30222               |
| educational | `AMB_RELAYS`             | 30142                      |
| longform    | `LONGFORM_CONTENT_RELAY` | 30023, 30024               |
| kanban      | `KANBAN_RELAYS`          | 30301, 30302, 8571         |

**Calendar date relays:** `CALENDAR_DATE_RELAYS` (`getCalendarDateCoverage()` in `relay-helper.js`) names relays among `CALENDAR_RELAYS` that answer NIP-52 date filters and hold every event of the others. The date-range loader then reads a window from them alone and skips walking the deployment's other calendar relays (they are walked when the date relay fails); fallback relays and user overrides are still walked, and the undated 'all' view still pages. Completeness is config, never inferred from NIP-11. The window answer is resumed like the walk (`resumeRequest` in `backward-paginate.js`).

`kindToAppRelayCategory(kind)` and `getAppRelaysForCategory(category)` live in `$lib/services/app-relay-service.svelte.js`. NIP-29 groups (kinds 9000-9009, 39000-39002) are a separate lane, not part of that helper's category set — see below.

**Groups relay:** `GROUPS_RELAYS` (env), read via `getGroupsRelays()` in `relay-helper.js` (`runtimeConfig.appRelays.groups`, no user-override/NIP-65 union — `publishToGroupRelay` writes to that relay only). Default `wss://groups.edufeed.org`, a pyramid-based relay with two behaviors stock relays lack: only whitelisted accounts may create a group (rejection "restricted: only members of this relay can create a group" — surfaced as the friendly `community_groups_relay_membership_required` i18n key via `isRelayMembershipRequired()` in `group-management.js`), and moderation events (9000-9009) older than 60s are rejected ("too old") — `publishToGroupRelay` re-stamps `created_at` and retries once to cover slow NIP-46 bunker approvals. **Live audio/video** follows the NIP-29 AV spec, not NIP-53: a bare `["livekit"]` tag on the group's kind 39000 marks an AV channel (restated on every 9002 — pyramid drops it from an edit that omits it), the client GETs `https://<relay>/.well-known/nip29/livekit/<group-id>` with a NIP-98 header for a LiveKit token (relay probe: 204 on `/.well-known/nip29/livekit`), and the relay publishes kind 39004 with the live participants. All of it lives in `src/lib/groups/livekit.js`, `call-presence*.js`, `group-call.svelte.js` and `components/groups/call/`; the in-call stage is loaded lazily so `livekit-client` never enters a route's static graph. Full guide: `docs/guides/publishing-to-nip29-groups.md`. **Guest links** let a non-member join one running call via a call pass (kind 9025, `docs/nips/nip29-call-passes.md`, `src/lib/groups/call-passes.js`) at `/call/<group pointer>#<code>`, without ever giving the guest a NIP-29 roster entry. **Quick call** (video button in a one-to-one DM): `src/lib/groups/quick-call.js` creates a standalone ephemeral group (9007 with a bare `["ephemeral"]` tag; the relay deletes it itself once the call is over) plus a call pass, and sends the `/call/…#<code>` link as a NIP-17 message that `CallInviteCard` renders with the live state from the pass check. **Scheduled meetings** are kind 31923 events with exactly one `h` tag (the group id) published to the group relay only (`src/lib/groups/meetings.js`, `schedule-meeting.js`; edits re-publish the same d-tag there via `edit-meeting.js`, renewing the guest pass with the same code so a shared link survives a reschedule); an optional guest link is a meeting pass (no `scope`, window from the meeting's start/end — see "Meeting passes" in `nip29-call-passes.md`), and `isChannelMeeting`/`withoutChannelMeetings` (`calendar-timing.js`) keep these events off every generic calendar surface, the IDB cache, and edit/share paths — their only home is the channel's `MeetingCard` and the community calendar's channel-calendar read. One opt-in exception, offered in open (world-readable, listed) channels only: the organiser can also list the meeting on the public calendar, which publishes a second ordinary kind 31923 (no `h` tag, d-tag `public-<meeting d>`, channel link as location) and marks the meeting `["listed", "public"]` (`src/lib/groups/public-meeting.js`).

### User Relay Overrides (Kind 30002)

Users can override app-specific relays per category via NIP-51 relay sets (d-tag `{APP_NAME}/{category}`, e.g. `Edufeed/educational`). **Because the d-tag embeds `APP_NAME`, changing `APP_NAME` on an existing deployment orphans all users' relay-set overrides.** Resolution: user override → server default. On login, `accounts.svelte.js` waits for `configReady`, fetches user's kind 30002 events, and populates the cache in `app-relay-service.svelte.js`.

```javascript
// ❌ Bypasses user overrides
const relays = runtimeConfig.appRelays?.educational || [];

// ✅ Use relay-helper (respects user overrides + gated mode)
import { getEducationalRelays } from '$lib/helpers/relay-helper.js';
```

**Config timing:** `configReady` store in `config.svelte.js` signals when `/api/config` has loaded. Module-load-time code (like `accounts.svelte.js`) must await it before reading runtime config.

**Key files:** `relay-helper.js`, `app-relay-service.svelte.js` (cache + `parseRelaySetEvent`), `accounts.svelte.js` (login fetches kind 30002 via the service), `config.svelte.js` (`configReady`).

### NIP-65 Outbox Model

Use `publishEvent(signedEvent, taggedPubkeys, { communityEvent })` from `$lib/services/publish-service.js`. It unions: author write relays (NIP-65) + tagged users' read relays + app-specific relays for the kind + community relays. The communities come from the event's own `h` tags (64-char hex only, so NIP-29 group ids never match; `communityEvent` is only an addition): per community its 10222 relays for the kind, global and enforced relays plus the communikey app relays, the 10222 looked up for at most 3 s when not in the store (`community-publish-relays.js`, shared with reposts and NIP-09 deletions). Backed by `relay-service.svelte.js` (NIP-65 helpers) and `relay-list-loader.js` (kind 10002).

**NIP-42 / NIP-70:** every per-relay publish goes through `publishWithAuth` (`relay-publish-auth.js`): an `auth-required` refusal is answered with the active account (`authenticateOnce`, never a second AUTH) and re-sent once; anonymous users never sign anything. A **protected** event (`["-"]`, the `ProtectedToggle` in the note and article composers) skips tagged users' read relays and identity broadcast relays and goes only to relays whose NIP-11 lists both 42 and 70 (`filterProtectedCapableRelays`); reposts never embed it (`communityRepost.js`). strfry only challenges when it refuses something, and applesauce 6's default publish retry parks on `waitForAuth` — never call `relay.publish` with the default retry for user events.

### NIP-46 Signer Permissions

Every bunker connect (`bunker-connection.js`: the `nostrconnect://` QR URI's
`perms`, the `bunker://` `connect`, and the Google/Pomegranate login that
goes through the same `connectWithBunkerUrl`) requests `buildNip46Permissions()`
from `$lib/helpers/nip46-permissions.js`: `get_public_key`, `sign_event:<kind>`
for `NIP46_SIGNED_KINDS` — every kind signed WITHOUT a user action (22242 relay
AUTH, 13 DM seals, 30078 app data, the identity lists, 9450/24450 webxdc
frames) plus everyday member kinds, all kinds of one action together (join =
9021 + 10009) — and the nip04/nip44 methods. Permissions travel only with the
initial `connect`, so a pairing made before this list existed keeps its old
grant until the user logs out and pairs again. Amber signs only pre-approved kinds
silently; anything else waits in its approval queue behind "Waiting for your
signing app…" — and login alone signs a kind 22242 AUTH for the groups relay,
so a bunker login without permissions always ended in that toast (laoc,
2026-11-04). Amber drops a bare `sign_event`, so **a kind the app starts
signing in the background must be added to `NIP46_SIGNED_KINDS`**. The list
is capped (test: the real URI stays ≤ QR version 25 at EC L) because it
travels inside the nostrconnect:// QR code — admin/moderator/beta kinds deliberately prompt once
in Amber instead. Community-key events never reach the bunker.

### Relay Hints

All `a`, `e`, `p` tags should include relay hints. Use `buildATagWithHint` / `buildETagWithHint` / `buildPTagsWithHints` from `$lib/services/publish-service.js` — each returns the tag with a `wss://...` hint appended.

### Relay Provenance (Seen Relays)

Applesauce tracks per-event relay provenance via `Symbol.for("seen-relays")`. Use `getSeenRelays(event)` (returns `Set<string> | undefined`) and `addSeenRelay` from `applesauce-core/helpers`. Always wrap relay URLs with `normalizeURL()` before comparison — it adds trailing slashes and lowercases hostnames.

**CRITICAL:** Event arrays using relay provenance MUST use `$state.raw()` — see [Svelte 5 Critical Patterns](#stateraw-for-event-arrays-with-symbol-data).

#### Relays and authors that arrive after mount

User override relays (kind 30002) and the curated/WoT author set resolve asynchronously after login. A feed re-reads both through `feed.sync()` from an `$effect` that tracks `$relayUpdateSignal` and `getCuratedCacheVersion()`; the SDK reconciles per relay (a new relay loads the current window, a grown author list requests only the added authors) and keeps per-relay coverage, so pagination never stops because the smallest relay emptied. One-shot surfaces that must react (the calendar's date-range loaders) keep the older pattern: diff `getXxxRelays()` against an initial `SvelteSet` and `fetchEvents` the new relays once.

### Relay List Health (kind 10002)

Signup publishes a default kind 10002 from `FALLBACK_RELAYS` (every entry must
stay free, open to new pubkeys and alive — nos.lol died in 2026-10 while still
in every signup's list). `src/lib/services/relay-health.js` probes the user's
own listed relays (one REQ for their 10002 each + NIP-11) and folds the
outcomes into a per-device localStorage history; the pure thresholds in
`helpers/relay-health.js` (`findDeadRelays`: failures on ≥2 distinct days over
≥3 days, no answer since) feed the Termi `deadRelay` hint, whose action
`replaceDeadRelay` edits the LATEST list in place (every other tag kept) —
never rebuilds it. The settings relay editor shows the same probe per row
(reachable / unreachable / no answer, "has your list", NIP-11 name + auth/paid
badges, "Erneut prüfen"). A timeout is no evidence; only a transport failure
counts.

**Pool liveness** (`stores/relay-liveness.js`, attached in
`nostr-infrastructure.svelte.js`): applesauce's `RelayLiveness` watches the
pool's connections and parks a relay that fails to connect (30 s → 5 min
cooldown, 1 h once "dead"), persisted per device in localStorage. It is
attached for observation only — **never pass it as the pool's `liveness`
option**: a pool-wide filter makes the timeline loader read a skipped relay's
instantly-empty page as "exhausted", leaves a `pool.group()` standing
subscription (inbox, DM wraps, chat) without a relay that recovers, and turns
a parked indexer into a false "no kind 10002/10050" verdict that the write
paths would act on. Apply it where skipping is safe: `timedPool` one-shots use
`skipParkedRelays(relayLiveness, relays)`, which never drops every relay, and
the event/address loaders' upstream `loaderRequest` skips parked relays for
lookups BY ID only (every filter just `ids`; a lone parked hint relay only
while other relays are online) — never for replaceables, profiles or relay
lists.

### Event Deletion (NIP-09)

Use `deleteEvent(event, activeUser)` from `src/lib/helpers/eventDeletion.js` for any content type. Returns `{success: boolean, error?: string}`. Auto-resolves relay category from event kind, verifies ownership, applies the deletion to EventStore optimistically, and uses `factory.delete([event])` (proper NIP-09 with e-tag + a-tag).

### ActionRunner (Event Mutations)

Use the `actionRunner` singleton (`src/lib/stores/action-runner.svelte.js`) for **modifying existing events** (CRUD on replaceables). It reads current state from EventStore, builds a new signed event via EventFactory, publishes via `publishEvent()` (outbox model), and writes back to EventStore.

```javascript
import { actionRunner } from '$lib/stores/action-runner.svelte.js';
import { AddEventToCalendar } from 'applesauce-actions/actions';
await actionRunner.run(AddEventToCalendar, calendarEvent, eventToAdd);
```

Available actions live in `applesauce-actions/actions` — `AddEventToCalendar`/`RemoveEventFromCalendar`, `CreateCalendar`, `FollowUser`/`UnfollowUser`, `BookmarkEvent`, etc. Use `mcp__applesauce__search_methods` to discover the full list.

**Use ActionRunner for CRUD on replaceables.** For brand-new events with no prior state to read (e.g., `factory.delete()` for NIP-09), use EventFactory directly. Wrap calls in try/catch — rejections surface the underlying publish/sign error.

## Educational Content (AMB - kind 30142)

AMB resource search (NIP-50), SKOS filters, and the resource form variants are covered by the `amb-educational` skill (`.claude/skills/amb-educational/SKILL.md`) — load it before touching `amb-search.js`, `searchQueryBuilder.js`, `ResourceFormWizard`, or `resource-form-variants.js`.

## Emojis

Two kinds, both everywhere a composer or reaction picker exists (`EmojiPicker`,
`EmojiInput` with its Slack-style `:xx` autocomplete, `ReactionPicker`):

- **Custom emojis (NIP-30):** the user's kind 10030 list → kind 30030 packs via
  `useUserEmojiSets()` (`stores/user-emoji-sets.svelte.js`); drafts keep the
  `:shortcode:` text form and the send paths add `emoji` tags
  (`customEmojisIn()` in `helpers/emoji-autocomplete.js`).
- **Unicode emojis:** generated per-locale datasets in `src/lib/data/emoji/`
  (`pnpm run generate:emoji`, from the `emojibase-data` devDependency: Unicode
  17, CLDR label + keywords in that locale, English `:shortcode:` vocabulary,
  skin-tone variants). Search matches localized keywords and English
  shortcodes alike, so it IS locale dependent — a German UI finds "daumen hoch"
  and `:thumbsup` both. The dataset loads lazily for the current Paraglide
  locale through `stores/emoji-data.svelte.js` (`getEmojiEntries()`, plus the
  per-device skin tone `getSkinTone()`); never import the JSON statically.
  Emojis are emitted in the fully-qualified wire form (U+FE0F only for
  text-default emojis like ❤️, none for 👍) so reactions match what other
  clients send. Adding an app locale = add it to `EMOJI_LOCALES` in the
  generator and re-run.

## DMs & Inbox

- **NIP-17 DMs:** `src/lib/services/dm-service.svelte.js` subscribes to kind 1059 gift wraps (`#p` = user) on the user's DM relays (kind 10050); sending goes through `gift-wrap-publish.js`. New users get a default kind 10050 pointing at `DM_RELAYS` at signup.
- **System (OS) notifications:** `src/lib/services/system-notifications.svelte.js` watches the DM and inbox services' reactive getters in a `$effect.root` (started/stopped by the root layout with the account) and fires browser `Notification`s for new known-sender DMs and unread inbox items — foreground only, no service-worker push. Concord channel toasts use the same gate (`shouldToast` in `$lib/helpers/system-notifications.js`) and the same per-device opt-in `appSettings.systemNotificationsEnabled`, toggled on `/settings` via `toggleSystemNotifications()` (`stores/notification-permission.svelte.js`, which asks the browser for permission). Toasts name the sender and what happened, never content. The inbox keeps a standing `pool.group(...).subscription` (`since` = now) beside its one-shot loaders so the bell — and these toasts — see new items live.
- **Inbox/notifications:** `src/lib/services/inbox-service.svelte.js`. Last-seen is synced as NIP-78 app data (d-tag `comcal/inbox/last-seen` — legacy name, do not change; existing users' state depends on it): the marker's value is the event's `created_at`, its content is a constant string (never JSON, never encrypted — Jumble's model), and it is published at most every 10 minutes per pubkey; the exact state lives in a localStorage mirror (single `global` key). Per-item read state in localStorage. Notifications are intentionally **ungated**: the inbox always queries fallback + user read relays even in gated mode — do not re-gate. The fold is display-side: replies, reactions, comments and mentions (`STRANGER_FOLD_KINDS`) from accounts outside the user's network (`isInNetwork`) get no row, no bell count and no OS toast — the inbox page counts them in one line and shows them on click (`splitStrangers` in `helpers/network-trust.js`, `getStrangerNotifications()`). An event seen on a `MEMBER_RELAYS` relay (edufeed.org: relay.edufeed.org, behind nspam and the member gate) is never folded, so a new user writing through the app still shows up — only those relays, not every app relay (relay-rpi is open and carried the spam wave of 2026-11-26), so a relay listed there must have a spam write policy.

## Calendar Events (NIP-52)

- Kind 31922: Date-based (all-day events)
- Kind 31923: Time-based (specific times)
- Required tags: `d` (identifier), `title`, `start`
- Always validate before display: `validateCalendarEvent(event)`
- Participants: NIP-52 `p` tags for Nostr users; people without an npub are stored as the app-specific `["participant", name, "", role]` tag (same slot layout). Both parse into `participants` (`pubkey` xor `name`) in `getCalendarEventMetadata`, and the `ParticipantsEditor` adds names via `ContactSearchInput`'s `acceptNameInput` row.

## Root Layout Import Budget

Everything `src/routes/+layout.svelte` reaches via static imports is preloaded
on every first visit (SvelteKit emits a modulepreload hint per chunk in the
route's static graph). Heavy chrome that only some surfaces need — every
global modal, `CommunitySidebar`, `ContentNavSidebar`, `TermiAssistant` — is
therefore loaded with `lazyComponent(() => import('...'))` from
`src/lib/helpers/lazy-component.svelte.js` (reading `.Component` triggers the
import; it is `null` until resolved). For bodies that should only load on
interaction (Navbar's dropdowns) read `.loaded` in the template and call
`.load()` from the trigger's `onpointerenter`/`onfocusin`. `ModalManager` keeps
a per-type registry of these. `src/lib/__tests__/root-layout-imports.test.js`
and the ModalManager test guard the budget — add new global modals to the
registry, never as static imports. Measure with a production build: count
`rel="modulepreload"` links in the SSR response for `/`.

**Never index the Paraglide namespace by a runtime key** (`m[key]`): it pins
all ~3.5k messages in every locale (~340KB) into one shared chunk. Registry
keys (`resource-form-variants.js`, Konfi `step4SubSteps`) resolve through the
static table in `src/lib/helpers/message-lookup.js` (`resolveMessage(key)`);
its drift test fails until a new registry key is added there. Tests that
partially mock `$lib/paraglide/messages` must also mock `message-lookup.js`
with `src/lib/__tests__/__mocks__/message-lookup.js`.

## SSR Considerations

Nostr-dependent routes must disable SSR:

```javascript
// +page.js
export const ssr = false;
export const prerender = false;

export async function load({ params }) {
  return { naddr: params.naddr };
}
```

Then fetch data client-side in the component using `$effect()`.

Link previews (OG tags) are injected server-side for ALL pages by `ogMetaHandle`
(`src/lib/server/og.js`): naddr/nevent content, `/p`+`/c` profiles, `/wiki/<topic>`,
and a default brand tag set (`static/og-default.png`, `APP_OG_DESCRIPTION`,
`OG_DEFAULT_IMAGE`) for everything else. Extraction reuses `getFeedCardData`.

**Crawler-facing content (GEO).** One indexability rule
(`src/lib/server/geo/indexability.js`) decides what search/AI crawlers may
index: articles, wiki entries and learning resources published through this
deployment (NIP-89 `client` tag = `CLIENT_NAME`) or by curated authors
(LONGFORM ∪ EDUCATIONAL ∪ `GEO_INDEX_AUTHORS`, cached server-side in
`curated-authors.js`), with a
minimal quality gate, and found on the deployment's own relays (the client tag
is forgeable). Those pages get `rel=canonical` (path from `eventRoutePath()`,
naddr with the first app relay as the only hint — the sitemap uses the same
function) and, in the treatment group (`GEO_SERVER_CONTENT_SHARE`, default
all), JSON-LD plus an `<article id="geo-content">` body before `</body>`.
Everything else — bulk-imported third-party metadata, other people's Nostr
content, profiles, social items, app routes (`isNoindexPath`), unresolvable
content — gets `<meta name="robots" content="noindex">`. So do **mirrors of
partner content** (`src/lib/server/geo/originals.js`, Google's syndication
advice — the partner's original keeps the visibility): an event with a
`["source", <url>]` tag (the blog form's "Ursprung"), a learning resource whose
d-tag is a URL, or — for partners that don't tag yet — a match of the
per-author `GEO_ORIGINAL_URLS` template whose page exists (HEAD, 24 h cache;
404 = edufeed original, no answer = provisional). The convention is the wiki
article `edufeed-original-sources` in edufeed/wikis. Rules: same HTML for
everyone, never switch on user agent (cloaking); `app.html` hides the block
for JS clients and the root layout removes it on mount; server-rendered
markdown/djot MUST go through `sanitizeServerHtml` (`htmlSanitize.js` is a
no-op outside the browser). `/sitemap.xml` (same rule, stale-while-revalidate,
shrink guard) and `/robots.txt` are routes; `SEARCH_INDEXING=false` (staging) disallows everything, drops the
sitemap and marks every page noindex; relay reads live in
`src/lib/server/relay-fetch.js`. Measurement: `geoStatsHandle`
(`src/lib/server/geo/crawler-stats.js`, first in the hooks sequence, active only
with `GEO_STATS_DIR`) writes daily counters of crawler requests (verified
against published IP ranges) and AI/search referrals — sums only, never IPs,
browser user agents or full referrers; keep it that way (no cookie banner and
no consent needed because nothing personal is stored).

## Development Environment

### Branching & Releases

`main` is the only long-lived branch. The old integration branch `dev` was
retired 2026-08-31 (merged into main) — never base new work on it.

- **All work happens on `pr/<slug>` branches off `main`**, developed in
  worktrees and merged via nostr PRs (`ngit`). The `pr/` prefix is what makes
  a push open a PR — see Git Remotes below.
- **Staging tracks main:** every push to `main` builds + smoke-tests the
  Docker image and publishes the `:dev` image tag (plus `:sha-<sha>`), which
  dev.edufeed.org runs. Image tag `:dev` is a staging label, not a branch.
- **Releases are git tags `vX.Y.Z` on main.** Pushing a `v*` tag publishes
  `:vX.Y.Z` and moves `:latest`. Prod deploys are manual Ansible (homelab
  repo) pulling `:latest`, so prod only advances when a release tag is cut.
  `CHANGELOG.md` (Keep a Changelog format) gets a section per release,
  assembled from the merge commits since the previous tag; the release
  commit bumps `package.json` and the changelog together.
- **Release candidates first:** the release commit is tagged `vX.Y.Z-rc.1`
  (any tag with a `-` publishes only its own image tag, never `:latest`),
  dev.edufeed.org is deployed pinned to it (homelab
  `--tags edufeed-app-dev -e edufeed_app_image_tag=vX.Y.Z-rc.N`) and
  tested there. Fixes land on main as normal PRs → `-rc.N+1`; nothing
  unrelated merges while an RC is open. When the RC is good, tag `vX.Y.Z`
  on the SAME commit — CI reuses the RC's `:sha-<sha>` image, so prod runs
  exactly what dev tested.
- **Unfinished features hide behind env feature flags** (e.g.
  `CONCORD_ENABLED`, `MEMBERSHIP_ENABLED`), never behind branches. Merged
  work must always leave main releasable.

CI lives in `.forgejo/workflows/docker-build.yml` (Forgejo Actions only;
GitHub is a passive mirror).

### Nix (Recommended)

The dev shell (Node 22 + pnpm + Chromium for the Playwright MCP browser) auto-activates via `direnv allow`, or enter manually with `nix develop`. Run git commits and pushes inside it: the husky hooks call pnpm.

### Git Worktrees

Prefer developing in **git worktrees** instead of swapping branches in the main checkout. This keeps the main working tree stable, avoids clobbering in-flight changes, and is essential for **multi-agent workflows** where several Claude sessions work in parallel on different branches without stepping on each other's files, dev servers, or `node_modules` state.

See the `superpowers:using-git-worktrees` skill for the mechanics (creating, listing, removing worktrees, branch isolation).

### Git Remotes (Nostr via ngit)

`origin` is a `nostr://` remote using the `ngit` CLI/remote-helper — the canonical git host. `forgejo` and `github` remain as named remotes and are also configured as extra `--push` URLs on `origin` (`git remote set-url --add --push origin <url>`), so a plain `git push` / `git push origin <branch>` fans out to all three. Fetch/pull only reads from nostr.

- Requires `ngit account login` (or `ngit account connect` for a NIP-46 bunker) before any push — once per machine. If a push hangs at `signing event (git state) with remote signer...`, it's waiting on bunker approval on your signer device, not a network failure.
- The pre-push hook (`pnpm check`) runs once **per push destination** — pushing to all three via `origin` triggers svelte-check 3×. A real push can take 1-2+ minutes.
- This repo has multiple nostr maintainers, each with their own storage bucket across `relay.ngit.dev` / `gitnostr.com` / `ngit.danconwaydev.com` — one `git push origin` can fan out to 6+ underlying targets. Run `ngit repo` to see current maintainers/servers.

## Testing

This project uses **Test-Driven Development (TDD)** — write failing tests first, then implement.

There is no automated end-to-end suite. The Playwright suite (`e2e/`) was removed 2026-11-24 (laoc): no CI job or hook ran it, so it rotted unnoticed, and its failures were selectors left behind by UI redesigns rather than bugs. Full flows are checked by hand on dev.edufeed.org with each release candidate, and in a real browser through the Playwright MCP while developing. Do not bring the suite back without a CI job that runs it.

- **Unit test** (`src/lib/__tests__/`) — helpers, stores, services, pure logic, URL parsers, filter functions. A browser-only quirk gets a unit test that simulates it (see `groups-helpers.chrome-parse.test.js` for Chrome's lenient URL parser); relay behavior gets the in-process mock relays in `src/lib/__tests__/fixtures/` (`mock-relay.js`, `nip29-relay.js`).
- **Component test** (`src/lib/components/__tests__/`) — a single component's rendering, props, events, a11y

### Vitest (Unit + Component Tests)

Commands: `pnpm test` / `test:watch` / `test:unit` (node) / `test:component` (jsdom). Config in `vite.config.js` test block. Place unit tests under `src/lib/__tests__/`, component tests under `src/lib/components/__tests__/`. Annotate with `/** @vitest-environment node */` or `/** @vitest-environment jsdom */`.

### Browser checks

Put screenshots in the gitignored screenshot dir so they don't pollute the working tree.

### Test Workflow

Before changing existing behavior, always follow this sequence:

1. **Check** — Search for existing tests covering the code being modified
2. **Baseline** — Run those tests to confirm they pass before your changes
3. **Extend** — Add tests for the new/changed behavior (TDD: write failing test first)
4. **Implement** — Make the code changes
5. **Verify** — Re-run all related tests, then check the flow in a real browser

For refactors that preserve behavior (like extracting a shared hook), add tests **before** the refactor to lock in the expected behavior, then verify they still pass after. Use component/unit tests for this.

## Design Principles

Verify applesauce APIs via MCP before writing new loader/model/subscription code: `mcp__applesauce__search_methods`, `search_docs`, `read_doc`.

## Theming & Colors

Single default theme: the **edufeed editorial** palette (warm beige page `base-200`, paper cards `base-100`, ink text, teal primary / red secondary / amber accent, Outfit font), defined as the DaisyUI `light` theme in `src/app.css`. Color mode is fixed to light — dark themes are retired; there is no user-facing theme picker. `stil`/`rpi` remain as env-gated deployment families (`THEME_DEFAULT_LIGHT`, exposed as `runtimeConfig.ui?.defaultLightTheme`; `THEME_DEFAULT_DARK` is inert). The `stil` family (transferkiosk.net palette, Open Sans) restates every `--c-*`/`--font-*` alias in its own `[data-theme='stil']` block after the `:root` aliases — `stil-theme-aliases.test.js` fails when a new alias is added to `:root` but not there. All fonts are self-hosted `@fontsource-variable` packages imported in the root layout; never load fonts from an external host.

**Style against tokens, never literals:** use DaisyUI semantic classes (`bg-base-100`, `text-primary`, …) or the global editorial aliases (`--c-hero`, `--c-band`, `--c-olive-2`, `--c-bg`, `--c-paper`, `--c-ink`, `--c-ink-soft`, `--c-cta`, `--c-rule`, `--font-display`, `--font-script`) defined once on `:root` in `src/app.css` from the active theme. Do NOT hardcode OKLCH values or define per-component `--c-*` blocks — pages must follow whichever theme a deployment ships.

| File                                         | Purpose                                       |
| -------------------------------------------- | --------------------------------------------- |
| `src/app.css`                                | Theme definition + `:root` editorial aliases  |
| `src/lib/stores/app-settings.svelte.js`      | Theme family state (colorMode fixed to light) |
| `src/routes/+layout.svelte` + `src/app.html` | Apply `data-theme` (keep both in sync)        |

## Buttons

Always DaisyUI `btn` classes — never hand-rolled text buttons. Standard sizes:

- `btn-sm` — chrome actions: hero buttons, settings rows, rail entries, card actions. This is the app default.
- `btn` (md) — modal actions and full forms.
- `btn-xs` — ONLY dense inline icon chrome (chat-header icon buttons). Never for standalone text actions: the shrunken label reads like a foreign typeface next to normal UI text (laoc, 2026-08-19).

Small confirm/input dialogs use the shared modal grammar (`modal modal-open` + `modal-box max-w-sm`, ghost cancel + primary action) instead of inline expanding inputs.

## Icon System

Icons live under `src/lib/components/icons/` (subfolders: `calendar/`, `ui/`, `actions/`, `social/`) with a shared `Icon.svelte` wrapper using `currentColor`. Import via the barrel: `import { SearchIcon } from '$lib/components/icons'`. Default size `w-5 h-5`; override via `class_` prop. New icons follow existing examples and must be re-exported from `index.js`.

## Skills

- `/communikey` - Communikey protocol (kinds 10222, 30000, 30222) for community management
