# Edufeed-App — instructions for coding agents

This file is the project's agent instructions (agents.md convention). `CLAUDE.md` only imports it, so Claude Code reads the same text. Topic skills live in `.agents/skills/` (`.claude/skills` is a symlink to it); load the one a task names. The protocol side — every event kind, our spec drafts, where we differ from a spec — is in `docs/protocol/`. Product and protocol decisions with their reasons are in `docs/decisions/`: read the record before changing behaviour it covers.

An agent-facing guide to the NIP-05 membership flow (config, form template, kind 1069 application, approval, Blossom) is in `docs/guides/agent-nip05.md`; its public short copy is served at `/llms.txt`.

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

`docs/protocol/kinds.md` lists every kind the app reads or writes, grouped by where its definition lives, with usage notes; it is generated from the registry `src/lib/protocol/kinds.js` (`node scripts/generate-kinds-doc.mjs`). `protocol-kinds.test.js` fails when code names a kind without an entry, when an entry is no longer used, when a kind we call our own is taken upstream (`upstream-kinds.json`, refreshed by `scripts/update-upstream-kinds.mjs`), or when `kinds.md` is stale. `protocol-schema.test.js` checks the tags the app's builders write against the registry-of-kinds schema (snapshot `registry-schema.json`, same script); give a new tag builder a case there. Before picking a new kind number for something of our own, check `upstream-kinds.json` and prefer an existing kind. Where the app knowingly differs from a spec: `docs/protocol/deviations.md` — add an entry when you write a tag or meaning no spec defines. An extension other clients must follow (a NIP addition too small for a NIP, how an edufeed or NOPE service behaves) is documented as an article in the `edufeed/wikis` repo (`git.edufeed.org/edufeed/wikis`, `articles/<d-tag>.md`, merge publishes it as kind 30818); the deviations entry links to it. Bugs found in applesauce, registry-of-kinds or nak go into `docs/protocol/upstream-issues.md`, with the workaround.

## Media Attestations (kind 1063) & webxdc

Image license attestation and webxdc interactive resources are covered by the `kind-1063-media` skill (`.agents/skills/kind-1063-media/SKILL.md`) — load it before touching `LicensedImageInput`, `LicenseModal`, `ImageLicenseOverlay`, `image-license.js`, or `src/lib/webxdc/`.

## Communikey Protocol

This app implements the Communikey community specification. Load the `communikey` skill for protocol details.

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

E2E-encrypted channels via `applesauce-concord`, behind the `CONCORD_ENABLED` feature flag (default off). Full rules, relay semantics, and the notification/read-state design live in the `concord` skill (`.agents/skills/concord/SKILL.md`) — load it for any Concord/CORD/kind-1059/Kanäle work. Three rules apply everywhere:

- All app access goes through `src/lib/concord/` (lint-enforced): never import `applesauce-concord` or `applesauce-core-concord` outside it.
- Concord code must never enter SSR chunks (dep tree has @noble/hashes v2 — see commit a9af9c87); the wrapper uses browser-guarded dynamic imports.
- Concord traffic never flows through the app's loaders or feed queries. Do not "fix" curated/WoT/gated modes by adding kind-1059 exclusions to feed code.

## Configuration

Runtime config loads from `/api/config` (sourced from `.env`) into `runtimeConfig` (`$lib/stores/config.svelte.js`). Wait for the `configReady` store before reading config at module load time. Every setting, the optional server endpoints (`/api/enrich`, `/api/blossom/*`, `/api/nip05`, …), gated mode and WoT filtering: `docs/guides/configuration.md`; all variables with defaults: `.env.example`.

Rules that apply everywhere:

- Read relays through the relay-helper functions (`getCalendarRelays`, `getEducationalRelays`, `getCommunikeyRelays`, `getArticleRelays`, `getKanbanRelays`, … in `$lib/helpers/relay-helper.js`); they respect gated mode and user overrides. Never read `runtimeConfig.appRelays.*` directly.
- Gated mode ON means only the app-specific relays, OFF adds the fallback relays. Notifications (inbox) are never gated.
- Blocked authors (`BLOCKED_PUBKEYS`) fail the shared EventStore's `verifyEvent`, so nothing of theirs reaches any model — the one gate for an operator-level block.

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

`kindToAppRelayCategory(kind)` and `getAppRelaysForCategory(category)` live in `$lib/services/app-relay-service.svelte.js`. NIP-29 groups (kinds 9000-9009, 39000-39002) are a separate lane, not part of that helper's category set — see the `nip29-groups` skill.

**Groups relay:** `GROUPS_RELAYS` (env), read via `getGroupsRelays()` in `relay-helper.js` (no user-override/NIP-65 union); write with `publishToGroupRelay`, which writes to that relay only. Everything about NIP-29 groups (relay rules, calls, guest links, quick calls, meetings) is in the `nip29-groups` skill.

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

AMB resource search (NIP-50), SKOS filters, and the resource form variants are covered by the `amb-educational` skill (`.agents/skills/amb-educational/SKILL.md`) — load it before touching `amb-search.js`, `searchQueryBuilder.js`, `ResourceFormWizard`, or `resource-form-variants.js`.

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

**Crawler-facing content (GEO).** `src/lib/server/geo/` decides what search and AI crawlers may index (`docs/guides/search-indexing.md`). Rules: same HTML for everyone, never switch on user agent (cloaking); server-rendered markdown/djot MUST go through `sanitizeServerHtml` (`htmlSanitize.js` is a no-op outside the browser); crawler statistics are sums only, never IPs, browser user agents or full referrers.

## Development Environment

### Branching & Releases

`main` is the only long-lived branch. All work happens on `pr/<slug>` branches off `main` in worktrees and is merged via nostr PRs (`ngit`). Releases are `vX.Y.Z` tags on `main`, tested first as `vX.Y.Z-rc.N` on dev.edufeed.org; unfinished features hide behind env feature flags, never behind branches, so `main` stays releasable. Details (RC flow, image tags, CHANGELOG, CI): `docs/guides/releasing.md`.

### Nix (Recommended)

The dev shell (Node 22 + pnpm + Chromium for the Playwright MCP browser) auto-activates via `direnv allow`, or enter manually with `nix develop`. Run git commits and pushes inside it: the husky hooks call pnpm.

### Git Worktrees

Prefer developing in **git worktrees** instead of swapping branches in the main checkout. This keeps the main working tree stable, avoids clobbering in-flight changes, and is essential for **multi-agent workflows** where several Claude sessions work in parallel on different branches without stepping on each other's files, dev servers, or `node_modules` state.

Worktrees live next to the checkout in `../edufeed-app-wt/<slug>` on a `pr/<slug>` branch based on `main`. In a new worktree run `pnpm install --offline` inside the nix shell (never symlink `node_modules`), and copy `.env` only when a dev server is needed.

### Git Remotes (Nostr via ngit)

`origin` is a `nostr://` remote using the `ngit` CLI/remote-helper — the canonical git host. `forgejo` and `github` remain as named remotes and are also configured as extra `--push` URLs on `origin` (`git remote set-url --add --push origin <url>`), so a plain `git push` / `git push origin <branch>` fans out to all three. Fetch/pull only reads from nostr.

- Requires `ngit account login` (or `ngit account connect` for a NIP-46 bunker) before any push — once per machine. If a push hangs at `signing event (git state) with remote signer...`, it's waiting on bunker approval on your signer device, not a network failure.
- The pre-push hook (`pnpm check`) runs once **per push destination** — pushing to all three via `origin` triggers svelte-check 3×. A real push can take 1-2+ minutes.
- This repo has multiple nostr maintainers, each with their own storage bucket across `relay.ngit.dev` / `gitnostr.com` / `ngit.danconwaydev.com` — one `git push origin` can fan out to 6+ underlying targets. Run `ngit repo` to see current maintainers/servers.

PR events are immutable once published, so get them right on the first push:

- Push a PR with explicit, ASCII-only options: `git push -u origin pr/<slug> -o 'title=…' -o 'description=…'` (literal `\n\n` between paragraphs). Without them a cached title or description from an earlier push can be reused; non-ASCII characters arrive mangled.
- The PR's branch name comes from the **checked-out** branch, not the pushed ref: check out (or work in the worktree of) each branch before pushing it. A closed PR keeps its branch name; a later push of that name updates the closed PR, so use a new name.
- A revision (force-push) never updates title or description: use `ngit pr set-subject <nevent> --subject …` and `ngit pr set-cover-note <nevent> --body …`. Check the result with `ngit pr view <nevent>`.
- `git push -d` means `--delete`, not ngit's `--defaults`.
- When starting on an issue, label it `in-progress` (`ngit issue label <nevent> --label in-progress`) and put open questions on the issue (`ngit issue comment`), not only in a chat.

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

### Working rules

How a change is verified before anyone is told it is done:

- **Plan, then simplify.** Before presenting a plan, check every new piece against existing applesauce actions and helpers, count the new files and components and reduce them, drop speculative options, and name the failing test first for each step.
- **Every UI state.** Screenshot default, hover, focus, selected/active and at least one unusual data shape (URL instead of text, a wrapping label, a missing field) — global CSS overrides hide regressions in non-default states.
- **Nostr against a live relay.** Run anything that queries or publishes before saying it works, and read published events back (`docs/decisions/0002-relay-ok-is-not-proof-of-storage.md`). Use `nak` for ad-hoc work (`nak req -k <kind> … </dev/null`: without stdin redirected it waits for input and prints nothing).
- **Test identities are recorded and removed.** Record every key, community or group created for a test before publishing anything, and delete what was created when done (kind 5, kind 9008 for groups, checked on the relay).
- **Related tests locally, the full suite in CI.** Run the tests that cover the change before pushing; the pre-push hook type-checks once. CI (`ci/test.Dockerfile`) runs check, lint and the full suite on every push to `main` and `pr/**`, and no image is built for a red commit. Do not merge a PR whose CI run failed; report failures that already exist on `main` as such, with the commit that caused them.
- **Subagents' claims are re-run.** A delegated "tests pass" or "check is clean" counts only after the same command was run again by whoever reports it.

## Design Principles

Verify applesauce APIs before writing new loader/model/subscription code, in the installed sources (`node_modules/applesauce-*/dist`): they are the version this app runs. The applesauce MCP server (`search_methods`, `search_docs`, `read_doc`) and https://applesauce.build/llms.txt describe the latest release, which can differ. Never plan custom code for something an applesauce action or helper already does.

## Agent Tools and Sources

Which source answers which question; prefer them over memory or older notes.

| Question                                       | Source                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| An upstream NIP, a kind, a tag                 | the `nostrbook` MCP server (reads the official NIPs repo live, kinds and tags from nostrbook.dev)                   |
| Our own NIPs (AMB, VOCAB, DIDACTIC, WORKSHEET) | the `edufeed/nips` repo, branch `edufeed-amb`, only those files: its copies of upstream NIPs lag behind upstream    |
| App-level extensions and deviations            | `docs/protocol/` in this repo                                                                                       |
| Extensions documented for other clients        | the `edufeed/wikis` repo (`articles/`), e.g. `edufeed-calendar-event-tags.md`                                       |
| Whether an event's tags fit the registry       | `nak-dev validate --all --schema <registry-of-kinds>/schema.yaml` (patched nak, `docs/protocol/upstream-issues.md`) |
| Every kind this app uses                       | `src/lib/protocol/kinds.js` (generated overview `docs/protocol/kinds.md`)                                           |
| applesauce APIs                                | `node_modules/applesauce-*/dist` (see Design Principles)                                                            |
| Curricula (Lehrpläne)                          | the `mem-mcp` server                                                                                                |
| What a relay actually stores                   | `nak req … </dev/null` against the relay                                                                            |

MCP servers the project needs are configured in `.pi/mcp.json` (pi; read once the project is trusted): `nostrbook` and `playwright` (Chromium from the nix dev shell, which therefore prints nothing on stdout), and `applesauce` (disabled while its server does not answer). Servers that need credentials or are personal belong in the user configuration (`~/.pi/agent/mcp.json`; Claude Code: the untracked `.mcp.json`). Pin server versions; `@latest` changes under you.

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

In `.agents/skills/`; load the skill when a task touches its area.

| Skill             | Area                                                                                         |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `communikey`      | Communities: kind 10222, following (30000), h-tagged content, section access, removal labels |
| `nip29-groups`    | Groups relay, channels, calls, guest links, quick calls, meetings                            |
| `concord`         | Concord private channels (CORD, kind 1059)                                                   |
| `amb-educational` | AMB resources (kind 30142), NIP-50 search, SKOS filters, resource forms                      |
| `kind-1063-media` | Image license attestations and webxdc                                                        |
| `termi`           | The Termi assistant                                                                          |
| `termi-lesson`    | Termi's lesson planner and the Werkbank                                                      |
