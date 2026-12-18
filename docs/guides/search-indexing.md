# Crawler-facing content (GEO)

What search and AI crawlers may index, and how it is measured.

One indexability rule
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
