/**
 * Public Configuration API Endpoint
 * This endpoint serves runtime configuration to the client.
 * Only non-sensitive configuration should be exposed here.
 */

import { json } from '@sveltejs/kit';
import { parseDiscoverContentTypes } from '$lib/helpers/discover-content-types.js';
import { env } from '$env/dynamic/private';
import { normalizePubkey } from '$lib/helpers/pubkey.js';
import {
  parseArray,
  parseBool,
  resolveCuratedConfig,
  resolveWotConfig
} from '$lib/server/env-parse.js';
import { getEligibilityConfig } from '$lib/server/blossom-eligibility.js';
import { resolveProfileImageUploadConfig } from '$lib/server/profile-image-upload.js';
import { isTermiLlmConfigured } from '$lib/server/termi/model-guard.js';
import { isEmbedConfigured } from '$lib/server/termi/embed.js';

/**
 * Like parseArray, but the literal `none` yields [] — the way to switch a
 * defaulted relay list OFF, since an empty env value means "use the default".
 * @param {string | undefined} value
 * @param {string[]} defaultValue
 * @returns {string[]}
 */
function parseArrayOrNone(value, defaultValue = []) {
  if (typeof value === 'string' && value.trim().toLowerCase() === 'none') return [];
  return parseArray(value, defaultValue);
}

/**
 * Deployment-level muted words: notifications and DM requests whose content
 * contains one of these (case-insensitive substring, like the user's own
 * NIP-51 muted words) are dropped for EVERY user of this instance. Built for
 * network-wide spam campaigns that rotate pubkeys ("Damus Airdrop") so each
 * user does not have to discover the mute list on their own. `MUTED_WORDS`
 * replaces the default when set; `MUTED_WORDS=none` disables the list.
 */
const DEFAULT_MUTED_WORDS = ['damus airdrop'];

/**
 * @param {string | undefined} value
 * @returns {string[]} lowercased, deduped
 */
function parseMutedWords(value) {
  if (value !== undefined && value.trim().toLowerCase() === 'none') return [];
  const words = parseArray(value, DEFAULT_MUTED_WORDS).map((w) => w.toLowerCase());
  return [...new Set(words)];
}

const NEVENT_REF = /^nevent1[a-z0-9]+$/;
const HEX_ID_REF = /^[0-9a-f]{64}$/i;

/**
 * Parse `WEBXDC_APPS` into an ordered list of kind-1063 event references
 * (nevent or 64-hex event id; hex is case-normalized to lowercase). Order is
 * preserved — the first entry is the picker's featured app. Invalid entries
 * are dropped with a warning rather than failing the whole config response.
 * @param {string | undefined} value
 * @returns {string[]}
 */
function parseWebxdcApps(value) {
  if (!value) return [];
  const out = [];
  for (const raw of value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (NEVENT_REF.test(raw)) {
      out.push(raw);
    } else if (HEX_ID_REF.test(raw)) {
      out.push(raw.toLowerCase());
    } else {
      console.warn(`[api/config] WEBXDC_APPS: dropping invalid event reference "${raw}"`);
    }
  }
  return out;
}

/**
 * Parse integer with default
 * @param {string | undefined} value
 * @param {number} defaultValue
 * @returns {number}
 */
function parseInt(value, defaultValue) {
  if (!value) return defaultValue;
  const parsed = Number.parseInt(value);
  return isNaN(parsed) ? defaultValue : parsed;
}

/**
 * Parse JSON string with default
 * @template T
 * @param {string | undefined} value
 * @param {T} defaultValue
 * @returns {T}
 */
function parseJSON(value, defaultValue) {
  if (!value) return defaultValue;
  try {
    return JSON.parse(value);
  } catch {
    return defaultValue;
  }
}

/**
 * Parse funding config with backward compatibility.
 * New format: IMPRINT_FUNDING as JSON array of {image, text}.
 * Old format: IMPRINT_FUNDING_IMAGE + IMPRINT_FUNDING_TEXT as single entry.
 * @param {Record<string, string|undefined>} env
 * @returns {Array<{image: string, text: string}>}
 */
function parseFunding(env) {
  if (env.IMPRINT_FUNDING) {
    return parseJSON(env.IMPRINT_FUNDING, []);
  }
  // Backward compat: wrap old single-entry vars into an array
  if (env.IMPRINT_FUNDING_IMAGE || env.IMPRINT_FUNDING_TEXT) {
    return [{ image: env.IMPRINT_FUNDING_IMAGE || '', text: env.IMPRINT_FUNDING_TEXT || '' }];
  }
  return [];
}

/**
 * HELP_URL: unset/blank → the "Erste Schritte" wiki article rendered in-app;
 * `none` → null (links hidden); anything else is used verbatim (trimmed).
 * @param {string | undefined} value
 * @returns {string | null}
 */
function parseHelpUrl(value) {
  const trimmed = (value || '').trim();
  if (!trimmed) return '/wiki/edufeed-erste-schritte';
  if (trimmed.toLowerCase() === 'none') return null;
  return trimmed;
}

/**
 * Parse theme value
 * @param {string | undefined} value
 * @param {'light' | 'dark' | 'stil' | 'stil-dark' | 'rpi' | 'rpi-dark'} defaultValue
 * @returns {'light' | 'dark' | 'stil' | 'stil-dark' | 'rpi' | 'rpi-dark'}
 */
function parseTheme(value, defaultValue) {
  if (!value) return defaultValue;
  const normalized = value.toLowerCase();
  if (
    normalized === 'light' ||
    normalized === 'dark' ||
    normalized === 'stil' ||
    normalized === 'stil-dark' ||
    normalized === 'rpi' ||
    normalized === 'rpi-dark'
  ) {
    return normalized;
  }
  return defaultValue;
}

/**
 * GET /api/config
 * Returns public configuration that can be safely exposed to the browser
 */
export function GET() {
  const blossomEligibility = getEligibilityConfig();
  const config = {
    // App branding
    appName: env.APP_NAME || 'Edufeed',
    appLogo:
      env.APP_LOGO ||
      'https://blossom.edufeed.org/f22e1410f09a9130757704b6dcd4c34774d2926b9cfd6cf2e4c4675c64d4333b.webp',
    gitRepo: env.APP_GIT_REPO || 'https://github.com/edufeed-org/edufeed-app',
    clientName: env.CLIENT_NAME || env.APP_NAME || 'Edufeed',

    // Relays - Fallback for users without kind 10002
    fallbackRelays: parseArray(env.FALLBACK_RELAYS),

    // NIP-17 DM relays (kind 10050) published as a default for new users
    dmRelays: parseArray(env.DM_RELAYS),

    // DM senders (hex or npub) whose conversations always count as "known" —
    // keeps platform welcome DMs out of the requests folder. Defaults to the
    // Edufeed and VocabulOER platform accounts.
    dmTrustedSenders: parseArray(env.DM_TRUSTED_SENDERS, [
      'bdc21f93b1e2cb75608cecd7a0a00a779779d9367dc9798bd9f213f06c95bc48', // Edufeed
      'd2689e2f41dabfba953da26655a94ce2aa4e029c383ee921c6a4deafab99a612' // VocabulOER
    ]),

    // App-specific relays (content goes here IN ADDITION to user's outbox)
    calendarRelays: parseArray(env.CALENDAR_RELAYS),
    // Of those, the date-aware relays that hold every event of the others
    calendarDateRelays: parseArray(env.CALENDAR_DATE_RELAYS),
    communikeyRelays: parseArray(env.COMMUNIKEY_RELAYS),
    ambRelays: parseArray(env.AMB_RELAYS),
    longformContentRelays: parseArray(env.LONGFORM_CONTENT_RELAY),
    kanbanRelays: parseArray(env.KANBAN_RELAYS),
    groupsRelays: parseArray(env.GROUPS_RELAYS),
    groupsEnabled: parseBool(env.GROUPS_ENABLED, false),

    // Dashboard relay feed picker (see relay-feed-options.svelte.js).
    // relaySources tokens: config | custom | nip65 | community
    feed: {
      relays: parseArray(env.FEED_RELAYS),
      relaySources: parseArray(env.FEED_RELAY_SOURCES, ['config', 'custom'])
    },

    // Gated mode configuration
    gatedMode: {
      default: parseBool(env.GATED_MODE_DEFAULT, false),
      force: parseBool(env.GATED_MODE_FORCE, false)
    },

    // Curated mode: per-category author filtering with global fallback
    curatedMode: {
      calendar: resolveCuratedConfig(env, 'CALENDAR'),
      communikey: resolveCuratedConfig(env, 'COMMUNIKEY'),
      educational: resolveCuratedConfig(env, 'EDUCATIONAL'),
      longform: resolveCuratedConfig(env, 'LONGFORM'),
      kanban: resolveCuratedConfig(env, 'KANBAN')
    },

    // WoT mode: include follows of anchor pubkeys as allowed authors
    wotMode: {
      enabled: parseBool(env.WOT_ENABLED, false),
      includeUserFollows: parseBool(env.WOT_INCLUDE_USER_FOLLOWS, true),
      calendar: resolveWotConfig(env, 'CALENDAR'),
      communikey: resolveWotConfig(env, 'COMMUNIKEY'),
      educational: resolveWotConfig(env, 'EDUCATIONAL'),
      longform: resolveWotConfig(env, 'LONGFORM'),
      kanban: resolveWotConfig(env, 'KANBAN')
    },

    // Deployment pubkey lists (npub / hex / kind 30000 list naddrs):
    // authors hidden everywhere, and bulk calendar sources hidden by default
    blockedPubkeys: parseArray(env.BLOCKED_PUBKEYS),
    calendarHiddenPubkeys: parseArray(env.CALENDAR_HIDDEN_PUBKEYS),

    // NIP-65 relay list discovery
    relayListLookupRelays: parseArray(env.RELAY_LIST_LOOKUP_RELAYS),

    // Profile indexer relays for bulk profile lookups
    indexerRelays: parseArray(env.INDEXER_RELAYS),

    // NIP-50 capable relays for free-text profile search (people pickers,
    // impersonation check). Lookup/fallback relays are NOT used for this —
    // strfry rejects the `search` filter field. Default: Brainstorm's
    // web-of-trust search relay, which ranks kind-0 hits by GrapeRank
    // instead of returning the first substring match (nostr.wine handed
    // back an empty junk "laoc" profile for "laoc"; laoc, 2026-09-21),
    // plus the edufeed AMB relay, which indexes kind 0 and finds edufeed
    // accounts Brainstorm has not picked up yet ("Gendering MINT digital";
    // 2026-09-29). `none` switches the remote leg off (follows + known
    // profiles only).
    profileSearchRelays: parseArrayOrNone(env.PROFILE_SEARCH_RELAYS, [
      'wss://tags.brainstorm.world/relay',
      'wss://amb-relay.edufeed.org'
    ]),

    // NIP-89 application handlers (kind 31990): where to look for apps that
    // can open an event kind this app has no view for. The generic detail
    // page lists them as "open in another app" links. Independent of gated
    // mode on purpose — handler announcements live on the wider network, and
    // a deployment that does not want to hand users off to third-party apps
    // sets APP_HANDLERS_ENABLED=false (or APP_HANDLER_RELAYS=none).
    appHandlers: {
      enabled: parseBool(env.APP_HANDLERS_ENABLED, true),
      // relay.nostr.band and nos.lol are dead (2026-10); relay.damus.io
      // stores no kind 31990. Keep legal/privacy-policy.de.md in step.
      relays: parseArrayOrNone(env.APP_HANDLER_RELAYS, ['wss://relay.primal.net'])
    },

    // Optional point of view for WoT-ranked profile search (npub or hex).
    // Appended as `observer:<hex>` to the NIP-50 search string on relays
    // that advertise the extension in NIP-11 (Brainstorm). Needs a
    // Brainstorm account for that pubkey to have any effect; the relay
    // falls back to its house perspective otherwise.
    profileSearchObserver: env.PROFILE_SEARCH_OBSERVER?.trim() || null,

    // NIP-85 trusted assertions (kind 30382): relays + provider keys whose
    // rank/hops/followers scores order and annotate people-picker results.
    // Never a hard filter — a teacher new to Nostr has no score anywhere.
    // `none` for either switches the layer off.
    trustAssertions: {
      relays: parseArrayOrNone(env.TRUST_ASSERTION_RELAYS, ['wss://scores.brainstorm.world']),
      providers: parseArrayOrNone(env.TRUST_ASSERTION_PROVIDERS, [
        // Brainstorm house key ("Woody's Brainstorm Assistant")
        'a64c7b8d9d89b9b399191c398002514c53cadf0712397a8ca0c36162813f4775'
      ])
    },

    // Default Blossom servers
    defaultBlossomServers: parseArray(env.DEFAULT_BLOSSOM_SERVERS, [
      'https://blossom.primal.net',
      'https://cdn.satellite.earth'
    ]),

    // Calendar
    calendar: {
      weekStartDay: parseInt(env.CALENDAR_WEEK_START_DAY, 1),
      // CALENDAR_LOCALE is deprecated and ignored: calendar names follow the
      // app language (Paraglide locale, helpers/dates.js activeDateLocale).
      timeFormat: env.CALENDAR_TIME_FORMAT || '24h',
      featuredAuthors: parseArray(env.CALENDAR_FEATURED_AUTHORS)
    },

    // Signup
    signup: {
      // Communities (npub or hex) pre-checked in the signup step-3 community picker.
      // Users can untick or skip; empty = no defaults. See SignupModal.
      suggestedCommunities: parseArray(env.SIGNUP_SUGGESTED_COMMUNITIES)
    },

    // Blossom (media uploads). `defaultBlossomServers` above are the
    // deployment's own servers (closed to eligible accounts when the gate is
    // on); `publicServers` is where everyone else uploads. The eligibility
    // inputs mirror the Blossom server's storage rules — the pubkey allowlist
    // itself is never exposed, only whether a gate exists and which domains.
    blossom: {
      maxFileSize: parseInt(env.BLOSSOM_MAX_FILE_SIZE, 5 * 1024 * 1024), // 5MB default
      publicServers: parseArray(env.PUBLIC_BLOSSOM_SERVERS, ['https://blossom.primal.net']),
      gated: blossomEligibility.gated,
      eligibleDomains: blossomEligibility.domains,
      // Avatars/banners of not-yet-eligible accounts go through the app server
      // (/api/blossom/profile-image). Only the fact is exposed, never the key.
      profileImageUpload: resolveProfileImageUploadConfig(env).enabled
    },

    // Geocoding (public settings only - API key stays on server)
    geocoding: {
      // Note: API key is NOT exposed here - it stays server-side
      cacheDurationDays: parseInt(env.GEOCODING_CACHE_DURATION_DAYS, 30),
      validation: {
        minAddressLength: parseInt(env.GEOCODING_MIN_ADDRESS_LENGTH, 10),
        minConfidenceScore: parseInt(env.GEOCODING_MIN_CONFIDENCE_SCORE, 5),
        requireAddressComponents: parseBool(env.GEOCODING_REQUIRE_ADDRESS_COMPONENTS, false),
        acceptedComponentTypes: parseArray(env.GEOCODING_ACCEPTED_COMPONENT_TYPES, [
          'road',
          'house',
          'building',
          'retail',
          'commercial',
          'industrial',
          'residential',
          'address',
          'postcode',
          'street',
          'neighbourhood',
          'city',
          'town',
          'village',
          'municipality',
          'county',
          'state',
          'country',
          'amenity',
          'venue',
          'place',
          'locality',
          'university'
        ])
      }
    },

    // Imprint
    imprint: {
      enabled: parseBool(env.IMPRINT_ENABLED, true),
      organization: env.IMPRINT_ORGANIZATION || 'ComCal GbR',
      address: {
        street: env.IMPRINT_ADDRESS_STREET || '',
        postalCode: env.IMPRINT_ADDRESS_POSTAL_CODE || '',
        city: env.IMPRINT_ADDRESS_CITY || '',
        country: env.IMPRINT_ADDRESS_COUNTRY || ''
      },
      contact: {
        email: env.IMPRINT_CONTACT_EMAIL || 'mail@comcal.net',
        phone: env.IMPRINT_CONTACT_PHONE || ''
      },
      representative: env.IMPRINT_REPRESENTATIVE || '',
      registrationNumber: env.IMPRINT_REGISTRATION_NUMBER || '',
      vatId: env.IMPRINT_VAT_ID || '',
      responsibleForContent: env.IMPRINT_RESPONSIBLE_FOR_CONTENT || '',
      funding: parseFunding(env)
    },

    // Footer
    footer: {
      fundingText: env.FOOTER_FUNDING_TEXT || 'gefördert vom BMBFSFJ (FKZ01PZ24007)'
    },

    // Help / user guide — target of the "Hilfe" links (account menu, Termi
    // chip, landing footer). In-app path or absolute URL; `none` hides them.
    help: {
      url: parseHelpUrl(env.HELP_URL)
    },

    // Termi LLM assistant — capability booleans only, keys never leave the
    // server. `embed`/`llm` additionally require their own env group to be
    // fully set; `llm` also refuses an external (non-SAIA) model id.
    termi: (() => {
      const enabled = parseBool(env.TERMI_AI_ENABLED, false);
      const embed = isEmbedConfigured(env);
      const llm = isTermiLlmConfigured(env);
      // Answer feedback: a NIP-17 message to this pubkey over DM_RELAYS only.
      // Without DM_RELAYS the feature is off — never the public fallback relays.
      const feedbackPubkey =
        parseArray(env.DM_RELAYS).length > 0 ? normalizePubkey(env.TERMI_FEEDBACK_NPUB) : null;
      return { enabled, embed, llm, ...(feedbackPubkey ? { feedbackPubkey } : {}) };
    })(),

    // Privacy policy: PRIVACY_POLICY_PATH names a Markdown file rendered at
    // /privacy (src/lib/server/privacy-policy.js). The client only learns
    // whether the page exists — that toggles the "Datenschutz" links.
    privacy: {
      enabled: !!(env.PRIVACY_POLICY_PATH || '').trim()
    },

    // Educational content
    educational: {
      searchDebounceMs: parseInt(env.EDUCATIONAL_SEARCH_DEBOUNCE_MS, 300),
      vocabularies: {
        learningResourceType: env.EDUCATIONAL_VOCAB_LEARNING_RESOURCE_TYPE || 'hcrt',
        about: env.EDUCATIONAL_VOCAB_ABOUT || 'hochschulfaechersystematik',
        audience: env.EDUCATIONAL_VOCAB_AUDIENCE || 'intendedEndUserRole'
      },
      // naddr references to kind 39737 ConceptScheme events. Keys match the
      // `SCHEME_NADDR_<UPPER_SNAKE>` env var slugs and are consumed by the
      // AMB wizard's vocab resolver (see `helpers/educational/vocabResolver.js`).
      schemeNaddrs: {
        schulfaecher: env.SCHEME_NADDR_SCHULFAECHER || '',
        hochschulfaecher: env.SCHEME_NADDR_HOCHSCHULFAECHER || '',
        educationalLevel: env.SCHEME_NADDR_EDUCATIONAL_LEVEL || '',
        hcrt: env.SCHEME_NADDR_HCRT || '',
        newLrt: env.SCHEME_NADDR_NEW_LRT || '',
        lrmiAudience: env.SCHEME_NADDR_LRMI_AUDIENCE || '',
        interactivityType: env.SCHEME_NADDR_INTERACTIVITY_TYPE || '',
        conditionsOfAccess: env.SCHEME_NADDR_CONDITIONS_OF_ACCESS || '',
        // EKW vocabularies (kind 39737) — surfaced for the EKW resource form variant.
        klassenstufen: env.SCHEME_NADDR_KLASSENSTUFEN || '',
        schulart: env.SCHEME_NADDR_SCHULART || '',
        ekwFach: env.SCHEME_NADDR_EKW_FACH || '',
        ekwLrt: env.SCHEME_NADDR_EKW_LRT || '',
        didaktischesKonzept: env.SCHEME_NADDR_DIDAKTISCHES_KONZEPT || '',
        methode: env.SCHEME_NADDR_METHODE || '',
        ekwKeywords: env.SCHEME_NADDR_EKW_KEYWORDS || '',
        // Konfi-Arbeit vocabularies (Spec A) — surfaced for the EKW Konfi-Bildungsbereich path.
        landeskirchen: env.SCHEME_NADDR_LANDESKIRCHEN || '',
        konfiZielgruppen: env.SCHEME_NADDR_KONFI_ZIELGRUPPEN || '',
        konfiLernformat: env.SCHEME_NADDR_KONFI_LERNFORMAT || '',
        konfiZeitstruktur: env.SCHEME_NADDR_KONFI_ZEITSTRUKTUR || '',
        konfiBeteiligte: env.SCHEME_NADDR_KONFI_BETEILIGTE || '',
        konfiMethode: env.SCHEME_NADDR_KONFI_METHODE || '',
        konfiMaterialaufwand: env.SCHEME_NADDR_KONFI_MATERIALAUFWAND || '',
        konfiTechnikbedarf: env.SCHEME_NADDR_KONFI_TECHNIKBEDARF || '',
        konfiThemen: env.SCHEME_NADDR_KONFI_THEMEN || '',
        konfiDimensionen: env.SCHEME_NADDR_KONFI_DIMENSIONEN || '',
        konfiLernorte: env.SCHEME_NADDR_KONFI_LERNORTE || ''
      }
    },

    // Resource form variants (AMB vs EKW, etc.)
    // Order in the env var determines picker display order + default variant.
    resourceFormVariants: {
      enabled: parseArray(env.RESOURCE_FORM_VARIANTS, ['amb']),
      // naddr references to kind 30168 form templates, keyed by variant id.
      // Env slug is `RESOURCE_FORM_TEMPLATE_NADDR_<VARIANT_ID upper-cased>`.
      // When set for a variant, that variant renders via the generic
      // template-driven form instead of the hardcoded wizard.
      templateNaddrs: {
        amb: env.RESOURCE_FORM_TEMPLATE_NADDR_AMB || '',
        ekw: env.RESOURCE_FORM_TEMPLATE_NADDR_EKW || '',
        hochschule: env.RESOURCE_FORM_TEMPLATE_NADDR_HOCHSCHULE || ''
      }
    },

    // /discover tabs offered by this deployment (see discover-content-types.js);
    // the "All" tab is derived client-side from the enabled feed types.
    discover: {
      contentTypes: parseDiscoverContentTypes(env.DISCOVER_CONTENT_TYPES)
    },

    // Logged-out landing: kind 30000 lists (naddrs) whose members — accounts
    // and communities — may appear in its live showcase. Unset = no live
    // content (the landing is the deployment's shop window, not a feed).
    // A per-type list replaces the global one for that panel only; the
    // community wall always follows the global list.
    landing: {
      showcaseLists: parseArray(env.LANDING_SHOWCASE_LISTS),
      showcaseListsByType: {
        learning: parseArray(env.LANDING_SHOWCASE_LISTS_LEARNING),
        events: parseArray(env.LANDING_SHOWCASE_LISTS_EVENTS),
        articles: parseArray(env.LANDING_SHOWCASE_LISTS_ARTICLES)
      }
    },

    // UI settings
    ui: {
      defaultLightTheme: parseTheme(env.THEME_DEFAULT_LIGHT, 'light'),
      defaultDarkTheme: parseTheme(env.THEME_DEFAULT_DARK, 'dark'),
      landingHeroImage: env.LANDING_HERO_IMAGE || '',
      discoverHeroImage: env.DISCOVER_HERO_IMAGE || ''
    },

    // Favicon configuration (allows whitelabel override)
    favicon: {
      ico: env.FAVICON_ICO || '/favicon.ico',
      svg: env.FAVICON_SVG || '/favicon.svg',
      png32: env.FAVICON_32 || '/favicon-32x32.png',
      png16: env.FAVICON_16 || '/favicon-16x16.png'
    },

    // Membership application (NIP-05 handle request flow)
    // All public — the actual NIP-05 service is provisioned manually in v1.
    membership: {
      enabled: parseBool(env.MEMBERSHIP_ENABLED, false),
      handleDomain: env.NIP05_HANDLE_DOMAIN || '',
      formAddress: env.MEMBERSHIP_FORM_ADDRESS || '',
      adminPubkeys: parseArray(env.MEMBERSHIP_ADMIN_PUBKEYS),
      // Relays every member (pubkey in the NIP-05 directory of handleDomain)
      // also publishes to, besides their own outbox — see member-relays.js.
      relays: parseArray(env.MEMBER_RELAYS)
    },

    // Cordn MLS private groups spike (evaluation track alongside Concord).
    // Coordinator is reached over ContextVM via the listed relays; with the
    // flag off there is zero Cordn UI and zero Cordn network traffic.
    cordnGroups: {
      enabled: parseBool(env.CORDN_GROUPS_ENABLED, false),
      // Comma-separated list; first entry is the default coordinator.
      coordinatorPubkeys: parseArray(env.CORDN_COORDINATOR_PUBKEY),
      relays: parseArray(env.CORDN_CONTEXTVM_RELAYS, ['wss://relay.contextvm.org'])
    },

    // Search coordinator: nope-mcp reached over ContextVM. It interprets a
    // learning-resource search and returns the cross-relay order; the app
    // re-orders its own results by it. Unset pubkey = off, no traffic.
    searchCoordinator: {
      pubkey: env.SEARCH_COORDINATOR_PUBKEY || null,
      relays: parseArray(env.SEARCH_COORDINATOR_RELAYS, ['wss://relay.edufeed.org'])
    },

    // Concord E2E-encrypted private channels (Beta). Dedicated relay set —
    // NEVER unioned with outbox/category relays.
    concord: {
      enabled: parseBool(env.CONCORD_ENABLED, false),
      relays: parseArray(env.CONCORD_RELAYS)
    },

    // AI agents (buzz-acp companions): the Agents pages, the agent badge and
    // /api/agent-config. Pairing relays carry NIP-46 traffic (kind 24133) and
    // default to the groups relays, which accept ephemeral events from anyone.
    agents: {
      enabled: parseBool(env.AGENTS_ENABLED, false),
      pairingRelays: parseArray(env.AGENT_PAIRING_RELAYS, parseArray(env.GROUPS_RELAYS)),
      downloadUrl: env.AGENT_DOWNLOAD_URL || null
    },

    // Read-only npub login ("browse as") — see docs/superpowers/specs/2026-07-16-google-and-npub-login-design.md
    npubLogin: {
      enabled: parseBool(env.NPUB_LOGIN_ENABLED, false)
    },

    // Google login via the Pomegranate FROST threshold signer (promenade).
    // Defaults point at the public community infrastructure; deployments can
    // self-host promenade and swap these without client changes.
    googleLogin: {
      enabled: parseBool(env.GOOGLE_LOGIN_ENABLED, false),
      centralUrl: env.POMEGRANATE_CENTRAL_URL || 'https://auth.njump.me',
      // which of the central server's login providers to use: `oidc` for a
      // self-hosted central in front of a Keycloak or other OIDC provider
      provider: env.POMEGRANATE_PROVIDER || 'google',
      // name shown on the login button and in texts, e.g. `edufeed` or a university's name
      label: env.POMEGRANATE_LABEL || 'Google',
      operatorUrls: parseArray(env.POMEGRANATE_OPERATOR_URLS, [
        'https://po.jumble.social',
        'https://po.coracle.social',
        'https://po.njump.me',
        'https://po.f7z.io',
        'https://po.nostrver.se'
      ])
    },

    // OER media-library search (proxied via the homelab oer-finder-plugin).
    // Only exposes whether it's enabled — the proxy URL stays server-side.
    oer: {
      enabled: Boolean(env.OER_PROXY_URL)
    },

    // Metadata cleaner (inspect/strip file metadata, compress PDFs before
    // upload). Only exposes whether it's enabled — the URL stays server-side.
    metadataCleaner: {
      enabled: Boolean(env.METADATA_CLEANER_URL)
    },

    // Webxdc sandbox host (interactive resources player)
    webxdc: {
      sandboxDomain: env.SANDBOX_DOMAIN || 'iframe.diy',
      // Curated apps offered first ("Empfohlen") in the composer's apps
      // picker, ordered — the first entry is featured. Each entry is a
      // kind-1063 event reference (nevent or hex id); the picker resolves
      // name/icon/hash from the event itself.
      curatedApps: parseWebxdcApps(env.WEBXDC_APPS)
    },

    // Instance-wide moderation defaults applied on top of each user's lists
    moderation: {
      mutedWords: parseMutedWords(env.MUTED_WORDS)
    }
  };

  return json(config);
}
