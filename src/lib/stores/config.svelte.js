/**
 * Runtime Configuration Store
 * This store holds the application configuration loaded from the API endpoint.
 * It provides a reactive way to access config throughout the application.
 *
 * Configuration source of truth: .env file → /api/config endpoint → this store
 */
import { writable } from 'svelte/store';
import {
  DISCOVER_CONTENT_TYPES,
  parseDiscoverContentTypes
} from '$lib/helpers/discover-content-types.js';

/**
 * Default configuration structure
 * These are minimal defaults used before the API config loads
 */
const defaultConfig = {
  name: 'Edufeed',
  logo: 'https://blossom.edufeed.org/f22e1410f09a9130757704b6dcd4c34774d2926b9cfd6cf2e4c4675c64d4333b.webp',
  gitRepo: 'https://github.com/edufeed-org/edufeed-app',
  clientName: 'Edufeed',
  // NIP-65 relay list discovery relays
  relayListLookupRelays: [],
  blockedPubkeys: [],
  calendarHiddenPubkeys: [],
  // Date-aware relays that hold all of CALENDAR_RELAYS' events (CALENDAR_DATE_RELAYS)
  calendarDateRelays: [],
  // Profile indexer relays for bulk profile lookups
  indexerRelays: [],
  // NIP-50 capable relays for free-text profile search (PROFILE_SEARCH_RELAYS)
  profileSearchRelays: [],
  profileSearchObserver: /** @type {string | null} */ (null),
  // NIP-89 handler discovery (APP_HANDLERS_ENABLED / APP_HANDLER_RELAYS)
  appHandlers: {
    enabled: true,
    relays: /** @type {string[]} */ ([])
  },
  trustAssertions: {
    relays: /** @type {string[]} */ ([]),
    providers: /** @type {string[]} */ ([])
  },
  // Fallback relays for users without kind 10002
  fallbackRelays: [],
  // Default NIP-17 DM relays (kind 10050) published for new users at signup
  dmRelays: [],
  // DM senders (hex or npub) whose conversations always count as "known"
  dmTrustedSenders: [],
  // App-specific relays (content goes here IN ADDITION to user's outbox)
  appRelays: {
    calendar: [], // kinds 31922-31925
    communikey: [], // kinds 10222, 30222
    educational: [], // kind 30142
    longform: [], // kind 30023
    kanban: [], // kinds 30301, 30302, 8571
    groups: [] // NIP-29 group hosts (creation targets)
  },
  // Enable NIP-29 moderated communities (requires groupsRelays)
  groupsEnabled: false,
  // Dashboard relay feed picker: deployment-curated relays + enabled sources
  // (tokens: config | custom | nip65 | community)
  feed: {
    relays: /** @type {string[]} */ ([]),
    relaySources: /** @type {string[]} */ (['config', 'custom'])
  },
  // /discover tabs offered by this deployment (DISCOVER_CONTENT_TYPES).
  // "All" is derived from the enabled feed types, never configured.
  discover: {
    contentTypes: /** @type {string[]} */ ([...DISCOVER_CONTENT_TYPES])
  },
  // Logged-out landing showcase lists (LANDING_SHOWCASE_LISTS, kind 30000
  // naddrs). Empty = the landing shows no live content. Per-type lists
  // (LANDING_SHOWCASE_LISTS_{LEARNING,EVENTS,ARTICLES}) replace it per panel.
  landing: {
    showcaseLists: /** @type {string[]} */ ([]),
    showcaseListsByType: /** @type {Record<string, string[]>} */ ({})
  },
  // Gated mode: when enabled, fetch only from app relays (exclude fallback relays)
  gatedMode: {
    default: false, // Default state for new users
    force: false // When true, users cannot disable gated mode
  },
  // Curated mode: per-category author filtering with global fallback
  curatedMode: {
    calendar: { sets: /** @type {string[]} */ ([]), direct: /** @type {string[]} */ ([]) },
    communikey: { sets: /** @type {string[]} */ ([]), direct: /** @type {string[]} */ ([]) },
    educational: { sets: /** @type {string[]} */ ([]), direct: /** @type {string[]} */ ([]) },
    longform: { sets: /** @type {string[]} */ ([]), direct: /** @type {string[]} */ ([]) },
    kanban: { sets: /** @type {string[]} */ ([]), direct: /** @type {string[]} */ ([]) }
  },
  // WoT mode: include follows of anchor pubkeys as allowed authors
  wotMode: {
    enabled: false,
    includeUserFollows: true,
    calendar: { anchors: /** @type {string[]} */ ([]) },
    communikey: { anchors: /** @type {string[]} */ ([]) },
    educational: { anchors: /** @type {string[]} */ ([]) },
    longform: { anchors: /** @type {string[]} */ ([]) },
    kanban: { anchors: /** @type {string[]} */ ([]) }
  },
  // Default Blossom servers for new users
  defaultBlossomServers: [],
  calendar: {
    weekStartDay: 1,
    timeFormat: '24h',
    featuredAuthors: /** @type {string[]} */ ([])
  },
  signup: {
    /** @type {string[]} */
    suggestedCommunities: []
  },
  blossom: {
    maxFileSize: 5 * 1024 * 1024, // 5MB
    /** Upload servers for accounts the closed deployment server refuses. */
    publicServers: /** @type {string[]} */ (['https://blossom.primal.net']),
    /** True when the deployment's Blossom server only accepts eligible accounts. */
    gated: false,
    /** True when the app server stores profile images for not-yet-eligible accounts. */
    profileImageUpload: false,
    /** NIP-05 domains whose handles are eligible (copy for UI text). */
    eligibleDomains: /** @type {string[]} */ ([])
  },
  geocoding: {
    cacheDurationDays: 30,
    validation: {
      minAddressLength: 10,
      minConfidenceScore: 5,
      requireAddressComponents: false,
      acceptedComponentTypes: [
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
      ]
    }
  },
  imprint: {
    enabled: true,
    organization: 'ComCal GbR',
    address: {
      street: '',
      postalCode: '',
      city: '',
      country: ''
    },
    contact: {
      email: 'mail@comcal.net',
      phone: ''
    },
    representative: '',
    registrationNumber: '',
    vatId: '',
    responsibleForContent: '',
    funding: /** @type {Array<{image: string, text: string}>} */ ([])
  },
  footer: {
    fundingText: 'gefördert vom BMBFSFJ (FKZ01PZ24007)'
  },
  help: {
    /** @type {string | null} */
    url: '/wiki/edufeed-erste-schritte'
  },
  // Termi router/assistant capabilities (TERMI_AI_ENABLED et al.).
  // feedbackPubkey: the support account answer feedback goes to; absent = no thumbs
  termi:
    /** @type {{ enabled: boolean, embed: boolean, llm: boolean, feedbackPubkey?: string }} */ ({
      enabled: false,
      embed: false,
      llm: false
    }),
  privacy: {
    enabled: false
  },
  educational: {
    searchDebounceMs: 300,
    vocabularies: {
      learningResourceType: 'hcrt',
      about: 'hochschulfaechersystematik',
      audience: 'intendedEndUserRole'
    },
    schemeNaddrs: {
      schulfaecher: '',
      hochschulfaecher: '',
      educationalLevel: '',
      hcrt: '',
      newLrt: '',
      lrmiAudience: '',
      interactivityType: '',
      conditionsOfAccess: ''
    }
  },
  // Resource form variants (AMB vs EKW, etc.). Order defines picker order + default.
  resourceFormVariants: {
    /** @type {string[]} */
    enabled: ['amb'],
    // naddr references to kind 30168 form templates, keyed by variant id. When
    // set for a variant, that variant renders via the generic template-driven
    // form instead of the hardcoded wizard. See resource-form-variants.js.
    /** @type {Record<string, string>} */
    templateNaddrs: {}
  },
  ui: {
    defaultLightTheme: 'light',
    defaultDarkTheme: 'dark',
    landingHeroImage: '',
    discoverHeroImage: ''
  },
  // Favicon configuration (allows whitelabel override)
  favicon: {
    ico: '/favicon.ico',
    svg: '/favicon.svg',
    png32: '/favicon-32x32.png',
    png16: '/favicon-16x16.png'
  },
  // Membership application (NIP-05 handle request flow)
  membership: {
    enabled: false,
    handleDomain: '',
    formAddress: '',
    adminPubkeys: /** @type {string[]} */ ([]),
    /** MEMBER_RELAYS: every member also publishes here (services/member-relays.js) */
    relays: /** @type {string[]} */ ([])
  },
  // Cordn MLS private groups spike
  cordnGroups: {
    enabled: false,
    /** @type {string[]} */
    coordinatorPubkeys: [],
    /** @type {string[]} */
    relays: []
  },
  // Search coordinator (nope-mcp over ContextVM); pubkey null = off
  searchCoordinator: {
    /** @type {string | null} */
    pubkey: null,
    /** @type {string[]} */
    relays: []
  },
  // Christmas decoration (FESTIVE_ENABLED)
  festive: { enabled: false },
  // Concord private channels
  concord: {
    enabled: false,
    relays: /** @type {string[]} */ ([])
  },
  // AI agents (see docs/superpowers/specs/2026-09-30-agent-companion-design.md)
  agents: {
    enabled: false,
    pairingRelays: /** @type {string[]} */ ([]),
    downloadUrl: /** @type {string | null} */ (null)
  },
  // Read-only npub login
  npubLogin: {
    enabled: false
  },
  // Google login via Pomegranate (promenade FROST threshold signer)
  googleLogin: {
    enabled: false,
    centralUrl: 'https://auth.njump.me',
    /** @type {string[]} */
    operatorUrls: [
      'https://po.jumble.social',
      'https://po.coracle.social',
      'https://po.njump.me',
      'https://po.f7z.io',
      'https://po.nostrver.se'
    ]
  },
  // OER media-library search availability (proxy URL stays server-side)
  oer: {
    enabled: false
  },
  // Metadata cleaner availability (service URL stays server-side)
  metadataCleaner: {
    enabled: false
  },
  webxdc: {
    sandboxDomain: 'iframe.diy',
    /** @type {string[]} ordered kind-1063 event refs (nevent or hex id); first is featured */
    curatedApps: []
  },
  moderation: {
    /** @type {string[]} instance-wide muted words (lowercase), merged with the user's NIP-51 words */
    mutedWords: []
  }
};

/**
 * Runtime configuration state
 * Initialized with defaults, then updated with runtime values from API
 */
let config = $state(defaultConfig);

/**
 * Track if config has been initialized to prevent re-initialization
 */
let initialized = false;

/**
 * Reactive store to signal when config is fully initialized.
 * Components can subscribe to this to wait for config before running config-dependent code.
 * Use $configReady (with $ prefix) in .svelte files for auto-subscription.
 * @type {import('svelte/store').Writable<boolean>}
 */
export const configReady = writable(false);

/**
 * Initialize or update the configuration
 * Called from the root layout after loading config from API
 * @param {any} runtimeConfig - Configuration from API endpoint
 */
export function initializeConfig(runtimeConfig) {
  if (initialized) return; // Skip if already initialized
  if (!runtimeConfig) {
    console.warn('Runtime config not available, using defaults');
    return;
  }

  initialized = true; // Mark as initialized BEFORE modifying state

  // Deep merge runtime config with defaults
  config = {
    ...defaultConfig,
    name: runtimeConfig.appName || defaultConfig.name,
    logo: runtimeConfig.appLogo || defaultConfig.logo,
    gitRepo: runtimeConfig.gitRepo || defaultConfig.gitRepo,
    clientName: runtimeConfig.clientName || defaultConfig.clientName,
    relayListLookupRelays:
      runtimeConfig.relayListLookupRelays || defaultConfig.relayListLookupRelays,
    blockedPubkeys: runtimeConfig.blockedPubkeys || defaultConfig.blockedPubkeys,
    calendarHiddenPubkeys:
      runtimeConfig.calendarHiddenPubkeys || defaultConfig.calendarHiddenPubkeys,
    calendarDateRelays: runtimeConfig.calendarDateRelays || defaultConfig.calendarDateRelays,
    indexerRelays: runtimeConfig.indexerRelays || defaultConfig.indexerRelays,
    profileSearchRelays: runtimeConfig.profileSearchRelays || defaultConfig.profileSearchRelays,
    profileSearchObserver:
      runtimeConfig.profileSearchObserver || defaultConfig.profileSearchObserver,
    appHandlers: {
      enabled: runtimeConfig.appHandlers?.enabled ?? defaultConfig.appHandlers.enabled,
      relays: runtimeConfig.appHandlers?.relays || defaultConfig.appHandlers.relays
    },
    trustAssertions: {
      relays: runtimeConfig.trustAssertions?.relays || defaultConfig.trustAssertions.relays,
      providers: runtimeConfig.trustAssertions?.providers || defaultConfig.trustAssertions.providers
    },
    fallbackRelays: runtimeConfig.fallbackRelays || defaultConfig.fallbackRelays,
    dmRelays: runtimeConfig.dmRelays || defaultConfig.dmRelays,
    dmTrustedSenders: runtimeConfig.dmTrustedSenders || defaultConfig.dmTrustedSenders,
    appRelays: {
      calendar: runtimeConfig.calendarRelays || defaultConfig.appRelays.calendar,
      communikey: runtimeConfig.communikeyRelays || defaultConfig.appRelays.communikey,
      educational: runtimeConfig.ambRelays || defaultConfig.appRelays.educational,
      longform: runtimeConfig.longformContentRelays || defaultConfig.appRelays.longform,
      kanban: runtimeConfig.kanbanRelays || defaultConfig.appRelays.kanban,
      groups: runtimeConfig.groupsRelays || defaultConfig.appRelays.groups
    },
    groupsEnabled: runtimeConfig.groupsEnabled ?? defaultConfig.groupsEnabled,
    feed: {
      relays: runtimeConfig.feed?.relays || defaultConfig.feed.relays,
      relaySources: runtimeConfig.feed?.relaySources || defaultConfig.feed.relaySources
    },
    discover: {
      contentTypes: parseDiscoverContentTypes(
        runtimeConfig.discover?.contentTypes || defaultConfig.discover.contentTypes
      )
    },
    landing: {
      showcaseLists: runtimeConfig.landing?.showcaseLists || defaultConfig.landing.showcaseLists,
      showcaseListsByType:
        runtimeConfig.landing?.showcaseListsByType || defaultConfig.landing.showcaseListsByType
    },
    gatedMode: {
      default: runtimeConfig.gatedMode?.default ?? defaultConfig.gatedMode.default,
      force: runtimeConfig.gatedMode?.force ?? defaultConfig.gatedMode.force
    },
    curatedMode: {
      calendar: runtimeConfig.curatedMode?.calendar || defaultConfig.curatedMode.calendar,
      communikey: runtimeConfig.curatedMode?.communikey || defaultConfig.curatedMode.communikey,
      educational: runtimeConfig.curatedMode?.educational || defaultConfig.curatedMode.educational,
      longform: runtimeConfig.curatedMode?.longform || defaultConfig.curatedMode.longform,
      kanban: runtimeConfig.curatedMode?.kanban || defaultConfig.curatedMode.kanban
    },
    wotMode: {
      enabled: runtimeConfig.wotMode?.enabled ?? defaultConfig.wotMode.enabled,
      includeUserFollows:
        runtimeConfig.wotMode?.includeUserFollows ?? defaultConfig.wotMode.includeUserFollows,
      calendar: runtimeConfig.wotMode?.calendar || defaultConfig.wotMode.calendar,
      communikey: runtimeConfig.wotMode?.communikey || defaultConfig.wotMode.communikey,
      educational: runtimeConfig.wotMode?.educational || defaultConfig.wotMode.educational,
      longform: runtimeConfig.wotMode?.longform || defaultConfig.wotMode.longform,
      kanban: runtimeConfig.wotMode?.kanban || defaultConfig.wotMode.kanban
    },
    defaultBlossomServers:
      runtimeConfig.defaultBlossomServers || defaultConfig.defaultBlossomServers,
    calendar: {
      ...defaultConfig.calendar,
      ...runtimeConfig.calendar
    },
    signup: {
      ...defaultConfig.signup,
      ...runtimeConfig.signup
    },
    blossom: {
      ...defaultConfig.blossom,
      ...runtimeConfig.blossom
    },
    geocoding: {
      ...defaultConfig.geocoding,
      ...runtimeConfig.geocoding,
      validation: {
        ...defaultConfig.geocoding.validation,
        ...runtimeConfig.geocoding?.validation
      }
    },
    imprint: {
      ...defaultConfig.imprint,
      ...runtimeConfig.imprint,
      address: {
        ...defaultConfig.imprint.address,
        ...runtimeConfig.imprint?.address
      },
      contact: {
        ...defaultConfig.imprint.contact,
        ...runtimeConfig.imprint?.contact
      },
      funding: runtimeConfig.imprint?.funding || defaultConfig.imprint.funding
    },
    footer: {
      ...defaultConfig.footer,
      ...runtimeConfig.footer
    },
    help: {
      ...defaultConfig.help,
      ...runtimeConfig.help
    },
    termi: {
      ...defaultConfig.termi,
      ...runtimeConfig.termi
    },
    privacy: {
      ...defaultConfig.privacy,
      ...runtimeConfig.privacy
    },
    educational: {
      ...defaultConfig.educational,
      ...runtimeConfig.educational,
      vocabularies: {
        ...defaultConfig.educational.vocabularies,
        ...runtimeConfig.educational?.vocabularies
      },
      schemeNaddrs: {
        ...defaultConfig.educational.schemeNaddrs,
        ...runtimeConfig.educational?.schemeNaddrs
      }
    },
    resourceFormVariants: {
      enabled:
        runtimeConfig.resourceFormVariants?.enabled || defaultConfig.resourceFormVariants.enabled,
      templateNaddrs:
        runtimeConfig.resourceFormVariants?.templateNaddrs ||
        defaultConfig.resourceFormVariants.templateNaddrs
    },
    ui: {
      ...defaultConfig.ui,
      ...runtimeConfig.ui
    },
    favicon: {
      ...defaultConfig.favicon,
      ...runtimeConfig.favicon
    },
    membership: {
      ...defaultConfig.membership,
      ...runtimeConfig.membership
    },
    cordnGroups: {
      ...defaultConfig.cordnGroups,
      ...runtimeConfig.cordnGroups
    },
    searchCoordinator: {
      ...defaultConfig.searchCoordinator,
      ...runtimeConfig.searchCoordinator
    },
    festive: { ...defaultConfig.festive, ...runtimeConfig.festive },
    concord: {
      ...defaultConfig.concord,
      ...runtimeConfig.concord
    },
    agents: {
      ...defaultConfig.agents,
      ...runtimeConfig.agents
    },
    npubLogin: {
      ...defaultConfig.npubLogin,
      ...runtimeConfig.npubLogin
    },
    googleLogin: {
      ...defaultConfig.googleLogin,
      ...runtimeConfig.googleLogin
    },
    oer: {
      ...defaultConfig.oer,
      ...runtimeConfig.oer
    },
    metadataCleaner: {
      ...defaultConfig.metadataCleaner,
      ...runtimeConfig.metadataCleaner
    },
    webxdc: { ...defaultConfig.webxdc, ...runtimeConfig.webxdc },
    moderation: { ...defaultConfig.moderation, ...runtimeConfig.moderation }
  };

  // Signal that config is ready for dependent code
  configReady.set(true);
}

/**
 * Reactive config getter
 * Use this to access config in components: const cfg = getConfig();
 */
export function getConfig() {
  return config;
}

/**
 * Export individual config sections for convenience
 */
export const runtimeConfig = {
  get value() {
    return config;
  },
  get appName() {
    return config.name;
  },
  get appLogo() {
    return config.logo;
  },
  get gitRepo() {
    return config.gitRepo;
  },
  get clientName() {
    return config.clientName;
  },
  get relayListLookupRelays() {
    return config.relayListLookupRelays;
  },
  /** @returns {string[]} */
  get blockedPubkeys() {
    return config.blockedPubkeys;
  },
  /** @returns {string[]} */
  get calendarHiddenPubkeys() {
    return config.calendarHiddenPubkeys;
  },
  /** @returns {string[]} */
  get calendarDateRelays() {
    return config.calendarDateRelays;
  },
  get indexerRelays() {
    return config.indexerRelays;
  },
  get profileSearchRelays() {
    return config.profileSearchRelays;
  },
  get profileSearchObserver() {
    return config.profileSearchObserver;
  },
  get appHandlers() {
    return config.appHandlers;
  },
  get trustAssertions() {
    return config.trustAssertions;
  },
  get fallbackRelays() {
    return config.fallbackRelays;
  },
  get dmRelays() {
    return config.dmRelays;
  },
  get dmTrustedSenders() {
    return config.dmTrustedSenders;
  },
  get appRelays() {
    return config.appRelays;
  },
  get feed() {
    return config.feed;
  },
  get discover() {
    return config.discover;
  },
  get landing() {
    return config.landing;
  },
  get defaultBlossomServers() {
    return config.defaultBlossomServers;
  },
  get calendar() {
    return config.calendar;
  },
  get signup() {
    return config.signup;
  },
  get blossom() {
    return config.blossom;
  },
  get geocoding() {
    return config.geocoding;
  },
  get imprint() {
    return config.imprint;
  },
  get footer() {
    return config.footer;
  },
  get help() {
    return config.help;
  },
  get termi() {
    return config.termi;
  },
  get privacy() {
    return config.privacy;
  },
  get educational() {
    return config.educational;
  },
  get ui() {
    return config.ui;
  },
  get gatedMode() {
    return config.gatedMode;
  },
  get curatedMode() {
    return config.curatedMode;
  },
  get wotMode() {
    return config.wotMode;
  },
  get favicon() {
    return config.favicon;
  },
  get resourceFormVariants() {
    return config.resourceFormVariants;
  },
  get membership() {
    return config.membership;
  },
  get cordnGroups() {
    return config.cordnGroups;
  },
  get searchCoordinator() {
    return config.searchCoordinator;
  },
  get festive() {
    return config.festive;
  },
  get concord() {
    return config.concord;
  },
  get agents() {
    return config.agents;
  },
  get groupsEnabled() {
    return config.groupsEnabled;
  },
  get npubLogin() {
    return config.npubLogin;
  },
  get googleLogin() {
    return config.googleLogin;
  },
  get oer() {
    return config.oer;
  },
  get metadataCleaner() {
    return config.metadataCleaner;
  },
  get webxdc() {
    return config.webxdc;
  },
  get moderation() {
    return config.moderation;
  }
};
