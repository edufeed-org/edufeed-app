# Configuration

Runtime configuration of edufeed-app: what `/api/config` delivers, which
environment variables feed it, the optional server endpoints, gated mode and
WoT filtering. The complete list of variables with defaults is `.env.example`.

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
- `termi.{enabled,embed,llm}` — Termi assistant, booleans only (`TERMI_AI_ENABLED`, default off = the old canned Termi). Everything about Termi is in the `termi` skill (router, tiers, tools, links, model choice, import, history, feedback) and the `termi-lesson` skill (lesson planner, Werkbank); rollout of the `TERMI_*` settings: `docs/guides/termi-rollout.md`.
- `educational` — search debounce, vocabulary choices, `schemeNaddrs` (kind 39737 ConceptScheme naddrs from `SCHEME_NADDR_*` env vars)
- `npubLogin.enabled` / `googleLogin.{enabled,centralUrl,operatorUrls}` — login methods (`NPUB_LOGIN_ENABLED`, `GOOGLE_LOGIN_ENABLED`, `POMEGRANATE_CENTRAL_URL`, `POMEGRANATE_OPERATOR_URLS`); Google = Pomegranate/promenade FROST bunker, accounts tagged via `account.metadata.pomegranateCentral`
- Whitelabel: `APP_LOGO`, hero images (`LANDING_HERO_IMAGE`, `DISCOVER_HERO_IMAGE`), favicons, imprint vars

## Server API endpoints

Besides `/api/config`, the app has server-side proxy endpoints (all optional, 503/hidden when their env is unset):

- `/api/enrich` — URL → form-prefill metadata via the deployed nope-mcp server (formerly amb-mcp; `NOPE_MCP_URL`, Keycloak client-credentials auth via `NOPE_MCP_TOKEN_URL`/`NOPE_MCP_CLIENT_ID`/`NOPE_MCP_CLIENT_SECRET`; legacy `AMB_MCP_*` names still read as a fallback)
- `/api/oer` — OER media-library image search proxy (`OER_PROXY_URL`)
- `/api/metaclean` — metadata-cleaner proxy for the pre-upload review step in `LicensedFileInput`/`LicensedImageInput` (`METADATA_CLEANER_URL`)
- `/api/curricula` — Lehrplan-ontology SPARQL cascade for the curriculum picker (`SPARQL_ENDPOINT_URL`)
- `/api/blossom/eligible` — `?pubkey=<hex|npub>` → `{eligible: true|false|null, gated}` (`null` = a NIP-05 directory could not be loaded yet; the client keeps "unknown" and retries), CORS-open prediction of the closed Blossom server's upload policy (no env = gate off, everyone eligible)
- `/api/blossom/profile-image` — `POST` raw image bytes + NIP-98 (payload = SHA-256 of the bytes) → blob descriptor. Stores avatars/banners of not-yet-eligible accounts on the deployment's Blossom server under an app key (`PROFILE_IMAGE_UPLOAD_NSEC`; unset = 503 and the client keeps the public-server path). Client entry point: `uploadProfileImage()` in `$lib/helpers/profile-image-upload.js`, used by `AvatarUploader`/`BannerUploader` via `uploadAndFindLicense(file, { profileImage: true })`. Every upload logs one JSON line (`profile-image-upload`: user pubkey, blob hash) — the only link between the blob and the account; set `PROFILE_IMAGE_UPLOAD_LOG` to a file on a volume so it survives redeploys
- `/api/nip05` — membership/handle admin proxy to the standalone nip-05-service (`NIP05_SERVICE_URL`, `NIP05_SERVICE_API_KEY`, allowlist `MEMBERSHIP_ADMIN_PUBKEYS`; feature flag `MEMBERSHIP_ENABLED`)

## Gated mode

Gated mode controls content sources for institutional/controlled deployments:

- **OFF** (default): app-specific relays + fallback relays (normal Nostr)
- **ON**: ONLY app-specific relays (curated experience)

Env vars: `GATED_MODE_DEFAULT`, `GATED_MODE_FORCE` (when true, users cannot toggle off). Toggle in `/settings`; page reloads on change.

Use the relay-helper functions (`getCalendarRelays`, `getEducationalRelays`, `getCommunikeyRelays`, `getArticleRelays`, `getKanbanRelays`) from `$lib/helpers/relay-helper.js` — they automatically respect gated mode + user overrides. Never read `runtimeConfig.appRelays.*` directly.

## WoT content filtering

WoT (Web of Trust) extends curated mode by using anchor pubkeys' follow graphs to build the allowed authors list.

**Effective Authors = Curated ∪ WoT Anchors ∪ WoT Follows (anchors' kind 3) ∪ User Follows**

Disabled by default. Unioned with curated in the same `getCuratedAuthors()` call — no separate API. Social content (reactions, comments, chat) is not filtered. Per-category anchors completely replace global anchors for that category.

**Env vars:** `WOT_ENABLED`, `WOT_INCLUDE_USER_FOLLOWS`, `WOT_ANCHOR_PUBKEYS` (global, hex or npub, comma-separated), plus per-category overrides `WOT_ANCHOR_PUBKEYS_{CALENDAR,COMMUNIKEY,EDUCATIONAL,LONGFORM,KANBAN}`.

**Key file:** `src/lib/services/curated-authors-service.svelte.js` (unified curated + WoT). User-follows lifecycle in `src/lib/stores/accounts.svelte.js`.
