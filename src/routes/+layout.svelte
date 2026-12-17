<script>
  import '../app.css';
  import '@fontsource-variable/roboto-condensed';
  import '@fontsource-variable/yanone-kaffeesatz';
  import '@fontsource-variable/outfit';
  import '@fontsource-variable/caveat';
  import '@fontsource-variable/open-sans';
  import '@fontsource-variable/jetbrains-mono';
  import Navbar from '$lib/components/Navbar.svelte';
  import ConnectionStatus from '$lib/components/shared/ConnectionStatus.svelte';
  import ModalManager from '$lib/components/ModalManager.svelte';
  import PublishStatusToast from '$lib/components/shared/PublishStatusToast.svelte';
  import GlobalFAB from '$lib/components/shared/GlobalFAB.svelte';
  import ScrollToTopButton from '$lib/components/shared/ScrollToTopButton.svelte';
  import RenderErrorCard from '$lib/components/shared/RenderErrorCard.svelte';
  import ImageWithFallback from '$lib/components/shared/ImageWithFallback.svelte';
  import { lazyComponent } from '$lib/helpers/lazy-component.svelte.js';
  import { isFestiveSeason } from '$lib/helpers/festive.js';
  import { getGroupCallState } from '$lib/groups/group-call.svelte.js';
  import DashboardNavSidebar from '$lib/components/dashboard/DashboardNavSidebar.svelte';
  import DashboardBottomTabBar from '$lib/components/dashboard/DashboardBottomTabBar.svelte';
  import { pageOwnsNavColumn } from '$lib/rail/rail-active.js';
  import { initializeConfig, runtimeConfig } from '$lib/stores/config.svelte.js';
  import { useActiveUser } from '$lib/stores/accounts.svelte';
  import { appSettings, initializeAppSettings } from '$lib/stores/app-settings.svelte.js';
  import { warmIdentity, hydrateDeletions } from '$lib/stores/event-cache.svelte.js';
  import { sessionEpoch } from '$lib/stores/session-epoch.svelte.js';
  import { createOwnedSlot } from '$lib/helpers/owned-slot.svelte.js';
  import { startPublishOutboxReplay } from '$lib/services/publish-service.js';
  import { configReady } from '$lib/stores/config.svelte.js';
  import { mediaOnServersSelector } from '$lib/helpers/blossom-trust.js';
  import {
    initializeAllCuratedAuthors,
    initializeAllWotAuthors
  } from '$lib/services/curated-authors-service.svelte.js';
  import { initBlockedAuthors } from '$lib/services/blocked-authors.svelte.js';
  import { initCalendarHiddenSources } from '$lib/services/calendar-sources.svelte.js';
  import { browser } from '$app/environment';
  import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
  import {
    leftServerRenderedPage,
    removeServerBody,
    removeServerHeadExtras
  } from '$lib/helpers/geo-server-content.js';
  import { resolve } from '$app/paths';
  import { recordNavigation } from '$lib/helpers/navigationHistory.js';
  import {
    hasStaticOwnBottomUI,
    isGuestCallLanding,
    mobileDockVisible
  } from '$lib/helpers/bottomUiVisibility.js';
  import { isCallGuest } from '$lib/groups/guest-flag.js';
  import { page, navigating } from '$app/stores';
  import { onMount, setContext } from 'svelte';
  import { hexToNpub } from '$lib/helpers/nostrUtils.js';
  import { buildCommunityPath } from '$lib/helpers/communityNavigation.js';
  import { getRandomQuote } from '$lib/data/loading-quotes.js';
  import { getLocale } from '$lib/paraglide/runtime.js';
  import * as m from '$lib/paraglide/messages';
  import { showToast } from '$lib/helpers/toast.js';
  import { getAppUpdateState } from '$lib/stores/app-update.svelte.js';
  import { shouldPromptUpdate } from '$lib/helpers/app-update.js';

  // Flag emojis on Windows (letters instead of flags) — lazy, browser-only;
  // see $lib/helpers/flag-emoji-polyfill.js
  onMount(() => {
    import('$lib/helpers/flag-emoji-polyfill.js').then((mod) => mod.installFlagEmojiPolyfill());
  });

  // Per-surface chrome, loaded on first use instead of statically: these sit
  // in the root layout, so a static import puts their whole dependency graph
  // into every page's modulepreload list — including the logged-out landing
  // page, which needs none of them.
  const lazyCommunitySidebar = lazyComponent(
    () => import('$lib/components/community/layout/CommunitySidebar.svelte')
  );
  const lazyContentNavSidebar = lazyComponent(
    () => import('$lib/components/community/layout/ContentNavSidebar.svelte')
  );
  const lazyTermiAssistant = lazyComponent(
    () => import('$lib/components/assistant/TermiAssistant.svelte')
  );
  // Christmas decoration on the landing page and the dashboard only — never
  // over a chat, a call or a form. Loaded in season, on those pages.
  const lazyFestiveLayer = lazyComponent(
    () => import('$lib/components/shared/FestiveLayer.svelte')
  );
  // A running call outlives the channel view (the call store owns the
  // connection); while no call stage is on screen the dock shows it. Only
  // loaded once a call starts — it pulls livekit-client.
  const lazyCallDock = lazyComponent(() => import('$lib/components/groups/call/CallDock.svelte'));
  const groupCall = getGroupCallState();

  // "A new version was deployed" — SvelteKit polls /_app/version.json
  // (kit.version in svelte.config.js); one persistent toast offers a reload.
  // Deferred while a call is live (a reload would drop the user out of the
  // room) and shown once per page lifetime: `updatePrompted` is a plain let
  // on purpose, so flipping it does not re-run the effect.
  const appUpdate = getAppUpdateState();
  let updatePrompted = false;
  $effect(() => {
    const inCall = groupCall.phase !== 'idle';
    if (
      !browser ||
      !shouldPromptUpdate({
        updateAvailable: appUpdate.updateAvailable,
        inCall,
        chunkFailed: appUpdate.chunkFailed,
        prompted: updatePrompted
      })
    ) {
      return;
    }
    updatePrompted = true;
    showToast(m.app_update_available({ appName: runtimeConfig.appName }), 'info', 0, {
      action: { label: m.app_update_reload(), onClick: () => location.reload() },
      dismissLabel: m.app_update_dismiss()
    });
  });

  let { children, data } = $props();

  const getActiveUser = useActiveUser();

  // Media on the deployment's own Blossom server is never blurred as a
  // stranger's (laoc, 2026-12-12). Only under the upload gate: without it the
  // default servers are public ones anyone can upload to.
  let ownMediaSelector = $derived(
    runtimeConfig.blossom?.gated ? mediaOnServersSelector(runtimeConfig.defaultBlossomServers) : ''
  );

  // Scroll restoration for the root <main> scroll surface.
  // SvelteKit only restores window scroll — <main> is the only scroll surface
  // after the unified-layout refactor, so we save/restore its scrollTop manually.
  /** @type {HTMLElement | undefined} */
  let mainElement;
  /** @type {Map<string, number>} */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state, only used in navigation callbacks
  const scrollPositions = new Map();

  // Random loading quote — picked once per page load
  const loadingQuote = getRandomQuote(getLocale());

  // Sidebar navigation — active state based on current route
  let currentCommunityPubkey = $derived($page.params.pubkey ? $page.data?.pubkey : null);
  let isOnCommunityRoutes = $derived(
    $page.url.pathname === '/c' || $page.url.pathname.startsWith('/c/')
  );
  let isDashboardActive = $derived(isOnCommunityRoutes && !currentCommunityPubkey);
  let isInsideCommunity = $derived(isOnCommunityRoutes && !!currentCommunityPubkey);
  // Guest link landing page: the guest sees the call, not the app's
  // navigation. A logged-in account keeps it, as in a call joined in the app.
  let isCallLanding = $derived.by(() => {
    const user = getActiveUser();
    return isGuestCallLanding({
      pathname: $page.url.pathname,
      hasUser: !!user,
      isGuest: !!user && isCallGuest(user.pubkey)
    });
  });
  let showDashboardNav = $derived(!!getActiveUser() && !isInsideCommunity && !isCallLanding);
  // Where the page renders its own channel column (a NIP-29 host's
  // HostChannelSidebar, or a standalone private area's rail), the app's
  // generic nav steps aside rather than making it a third nav column beside
  // a chat. Deliberately separate from showDashboardNav, which also drives
  // the MOBILE bottom bar and main's padding: the sidebar is desktop-only,
  // so nothing about mobile should change here.
  let pageOwnsNav = $derived(pageOwnsNavColumn($page.url.pathname));

  // Pages with master/detail patterns (e.g. /c/messages) can opt in to the
  // "own bottom UI" rule reactively, so the bottom nav stays visible on the
  // list view but hides on the detail view where the page draws its own
  // bottom composer.
  //
  // These page → root registrations are owned slots: `claim(getter)` returns
  // a release that is a no-op once a later claim took over. A bare
  // `set(undefined)` on destroy is NOT safe here — the session-epoch {#key}
  // below mounts the new route tree before destroying the old one, so the
  // old teardown would wipe the new page's registration.
  /** @type {ReturnType<typeof createOwnedSlot<() => boolean>>} */
  const pageHasOwnBottomUISlot = createOwnedSlot();
  setContext('setPageHasOwnBottomUI', pageHasOwnBottomUISlot.claim);

  // Separately, pages can declare they already provide a primary "create"
  // affordance (e.g. /c/messages has a "Neu" button to start a new DM).
  // When set, the desktop floating button is hidden; the sheet stays
  // mountable so the phone dock's Erstellen item keeps working.
  /** @type {ReturnType<typeof createOwnedSlot<() => boolean>>} */
  const pageHasOwnCreateActionSlot = createOwnedSlot();
  setContext('setPageHasOwnCreateAction', pageHasOwnCreateActionSlot.claim);
  let pageHasOwnCreateAction = $derived(pageHasOwnCreateActionSlot.value?.() ?? false);

  // Hide global floating buttons on views that manage their own bottom UI
  // (chat input, DM input, create/edit wizards whose own CTAs sit at the bottom right).
  let hasOwnBottomUI = $derived(
    (() => {
      const pathname = $page.url.pathname;
      if (hasStaticOwnBottomUI({ pathname, viewParam: $page.url.searchParams.get('view') })) {
        return true;
      }
      if (pathname.startsWith('/c/messages') || pathname.startsWith('/c/groups')) {
        // Page reports whether a thread/group chat is currently open
        return pageHasOwnBottomUISlot.value?.() ?? false;
      }
      return false;
    })()
  );

  const festive = $derived(
    !!runtimeConfig.festive?.enabled &&
      isFestiveSeason() &&
      !hasOwnBottomUI &&
      ($page.url.pathname === '/' || isDashboardActive)
  );

  // Phone dock: one bar everywhere (also inside communities since PR 2 of the
  // mobile chrome redesign); desktop keeps showDashboardNav for the sidebar.
  // <main> pads for it by 5.75rem + the safe-area inset: 4px top padding +
  // 56px items + 1px border + the 24px raised Erstellen circle (+ 7px air),
  // plus the home-indicator inset phones add below the dock.
  let showMobileDock = $derived(
    mobileDockVisible({
      hasUser: !!getActiveUser(),
      pathname: $page.url.pathname,
      viewParam: $page.url.searchParams.get('view'),
      pageOwnsBottomUI: hasOwnBottomUI
    })
  );

  /**
   * Handle community selection from sidebar
   * @param {string} pubkey
   */
  function handleCommunitySelect(pubkey) {
    const npub = hexToNpub(pubkey);
    if (npub) {
      goto(resolve(/** @type {any} */ (buildCommunityPath(npub, $page.url.searchParams))));
    }
  }

  function handleHomeSelect() {
    goto(resolve('/c/'));
  }

  // Signal to child layouts that the root layout provides CommunitySidebar
  setContext('workspaceShell', true);

  // ContentNavSidebar is mounted here in the chrome row. Its data
  // (selectedContentType, communityProfile, restrictedTabs, etc.) is loaded
  // by c/[pubkey]/+layout.svelte and exposed via this context getter so we
  // don't lift community-data loading up to the root layout. Owned slot for
  // the same remount reason as above — this is the registration that went
  // missing on an account switch inside a community (sidebar with content
  // types + channels gone until the next navigation).
  /** @typedef {import('$lib/types/layout.js').ContentNavData} ContentNavData */
  /** @type {ReturnType<typeof createOwnedSlot<() => ContentNavData>>} */
  const contentNavSlot = createOwnedSlot();
  setContext('setContentNavData', contentNavSlot.claim);
  let contentNavData = $derived(contentNavSlot.value?.());

  // Initialize runtime config synchronously before any child components render.
  // The initialized guard inside initializeConfig() prevents double-initialization.
  // svelte-ignore state_referenced_locally
  if (data.config) {
    initializeConfig(data.config);
  }

  // Re-initialize app settings after config is loaded
  $effect(() => {
    initializeAppSettings();
  });

  // Apply theme to document (supplements the inline script in app.html which handles initial load)
  $effect(() => {
    if (browser) {
      document.documentElement.setAttribute('data-theme', appSettings.effectiveTheme);
    }
  });

  // Hide the static HTML loader once Svelte takes over (replaced by Svelte loading view with quote)
  if (browser) {
    const loader = document.getElementById('app-loader');
    if (loader) loader.style.display = 'none';
    removeServerBody(document);
  }

  // Canonical link + JSON-LD from the server describe the first page only.
  afterNavigate(({ from, to }) => {
    if (leftServerRenderedPage(from, to)) removeServerHeadExtras(document);
  });

  // Reveal the app once initialization is complete (see app.html CSS hide-until-ready)
  $effect(() => {
    if (browser && curatedReady) {
      document.body.classList.add('app-ready');
    }
  });

  // Pre-warm app relays on app init (fire-and-forget)
  $effect(() => {
    if (browser) {
      import('$lib/services/relay-warming-service.svelte.js').then(
        ({ warmAppRelays, startHealthCheck }) => {
          warmAppRelays();
          startHealthCheck();
        }
      );
    }
  });

  // Initialize curated/WoT authors before rendering children.
  // Uses localStorage cache for near-instant repeat visits, with background relay refresh.
  let curatedReady = $state(!browser);

  $effect(() => {
    if (!browser) return;
    const TIMEOUT_MS = 3_000;
    Promise.race([
      Promise.all([
        initializeAllCuratedAuthors(),
        initializeAllWotAuthors(),
        // Deployment block list + hidden calendar sources: direct pubkeys
        // apply at once, kind 30000 lists resolve alongside the curated sets
        initBlockedAuthors(),
        initCalendarHiddenSources()
      ]),
      new Promise((resolve) => setTimeout(resolve, TIMEOUT_MS))
    ])
      .then(() => {
        curatedReady = true;
      })
      .catch(() => {
        curatedReady = true;
      });
  });

  /** True while the focused element is a text field inside <main>. */
  function isTypingInMain() {
    const el = document.activeElement;
    return (
      el instanceof HTMLElement &&
      !!mainElement?.contains(el) &&
      (el instanceof HTMLTextAreaElement ||
        el.isContentEditable ||
        (el instanceof HTMLInputElement &&
          !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'file'].includes(el.type)))
    );
  }

  // Save <main> scroll position before leaving a route so we can restore it on back/forward.
  beforeNavigate(({ from }) => {
    if (!from?.url || !mainElement) return;
    const key = from.url.pathname + from.url.search;
    scrollPositions.set(key, mainElement.scrollTop);
  });

  // Track in-app navigation for back button + restore <main> scroll position.
  // Content from EventStore loaders renders asynchronously after navigation, so
  // the target scrollTop may exceed scrollHeight on the first frame and get
  // clamped to 0. We retry across a few frames until the browser accepts the
  // requested position or we exhaust a small budget. `saved ?? 0` preserves
  // SvelteKit's default behavior of landing fresh navigations at the top.
  afterNavigate(({ from, to, type }) => {
    recordNavigation(from);
    if (!to?.url) return;
    const key = to.url.pathname + to.url.search;
    // A fresh navigation to a section anchor (wiki heading deep links such as
    // the user guide's #was-bedeutet-verifiziert) is scrolled by the content
    // itself once it has rendered — forcing the top here would undo that.
    if (to.url.hash && !scrollPositions.has(key)) return;
    // Someone typing into a field inside <main> is not "arriving" anywhere:
    // search inputs sync their query to the URL (`?search=…` via goto with
    // keepFocus + noScroll), and yanking <main> to the top mid-word scrolls
    // the field out of view — on iOS the keyboard then loses the field too.
    // Back/forward still restores: the user asked for a different page there.
    if (type !== 'popstate' && isTypingInMain()) return;
    const saved = scrollPositions.get(key) ?? 0;
    // Yield to the user: if they scroll/touch/key during the retry window,
    // abort the restore loop so we don't fight their input.
    let cancelled = false;
    const cancel = () => {
      cancelled = true;
    };
    // Only treat scroll-intent keys as cancel signals — avoids false cancels
    // from users typing in autofocused inputs right after navigation.
    const SCROLL_KEYS = new Set([
      'ArrowUp',
      'ArrowDown',
      'PageUp',
      'PageDown',
      'Home',
      'End',
      ' ',
      'Spacebar'
    ]);
    const onKey = (/** @type {KeyboardEvent} */ e) => {
      if (SCROLL_KEYS.has(e.key)) cancelled = true;
    };
    const opts = { passive: true, capture: true };
    const cleanup = () => {
      window.removeEventListener('wheel', cancel, opts);
      window.removeEventListener('touchstart', cancel, opts);
      window.removeEventListener('keydown', onKey, opts);
    };
    window.addEventListener('wheel', cancel, opts);
    window.addEventListener('touchstart', cancel, opts);
    window.addEventListener('keydown', onKey, opts);
    let attempts = 0;
    const tryRestore = () => {
      if (cancelled || !mainElement) {
        cleanup();
        return;
      }
      mainElement.scrollTop = saved;
      attempts++;
      // Keep trying while the browser clamps below the target (content not tall
      // enough yet) — bail after ~30 frames (~500ms at 60fps).
      if (mainElement.scrollTop < saved - 1 && attempts < 30) {
        requestAnimationFrame(tryRestore);
      } else {
        cleanup();
      }
    };
    requestAnimationFrame(tryRestore);
  });

  // Replay cached NIP-09 deletions into the event store once on boot so
  // deleted events stay filtered after a reload (the cache itself has no
  // deletion semantics). Runs for anonymous + logged-in users.
  $effect(() => {
    if (!browser) return;
    hydrateDeletions();
  });

  // Replay signed events that never reached a relay (persistent publish
  // outbox), once runtime config is in — the relay computation reads it.
  // Idempotent; also re-runs on the browser's `online` event.
  $effect(() => {
    if (!browser || !$configReady) return;
    startPublishOutboxReplay();
  });

  // Start the Concord private-channels session lifecycle (no-op unless
  // CONCORD_ENABLED). Idempotent — safe even though $effect can re-run.
  // Dynamic import of the $lib/concord barrel (this is the barrel's intended
  // non-component call site — see index.js's header comment): the barrel
  // itself is SSR-clean (it deliberately does not re-export storage.js), but
  // client.svelte.js's own internal dynamic imports pull in
  // applesauce-concord/applesauce-core-concord once initConcordService()
  // actually runs, so this stays a dynamic import rather than a static
  // top-of-file one to keep that whole dependency tree out of the server
  // bundle regardless (see CLAUDE.md's Concord SSR note).
  $effect(() => {
    if (!browser) return;
    import('$lib/concord').then(({ initConcordService }) => {
      initConcordService();
    });
  });

  // Membership-handle grant detection ("your address is ready"): feeds the
  // bell count, the inbox rows and Termi's hint. The grant is polled from the
  // well-known directory, never received as an event, so no loader sees it.
  // Idempotent; follows account switches internally.
  $effect(() => {
    if (!browser) return;
    import('$lib/stores/nip05-ready-alert.svelte.js').then(({ initNip05ReadyAlert }) => {
      initNip05ReadyAlert();
    });
  });

  // Blossom upload eligibility (closed deployment server): one probe per
  // account, re-checked after a NIP-05 handle grant. Lazy for the same
  // import-budget reason as the alert above.
  $effect(() => {
    if (!browser) return;
    import('$lib/stores/blossom-eligibility.svelte.js').then(({ initBlossomEligibility }) => {
      initBlossomEligibility();
    });
  });

  // Initialize inbox + wave toasts on login, cleanup on logout
  // Also warm the persistent event cache with identity data
  $effect(() => {
    if (!browser) return;
    const account = getActiveUser();
    // Warm the persistent event cache with own identity events + followed-users' profiles.
    // Fire-and-forget — internally swallows errors, no-op when account is null.
    warmIdentity({ activeUserPubkey: account?.pubkey ?? null });
    if (account) {
      import('$lib/services/inbox-service.svelte.js').then(({ initializeInbox }) => {
        initializeInbox(account.pubkey);
      });
      import('$lib/services/wave-service.svelte.js').then(({ initializeWaveToasts }) => {
        initializeWaveToasts(account.pubkey);
      });
      // OS-level toasts for new DMs and inbox items (opt-in on /settings).
      import('$lib/services/system-notifications.svelte.js').then(
        ({ startSystemNotifications }) => {
          startSystemNotifications(account.pubkey);
        }
      );
      // Sound and tab-title count for new messages while the tab is hidden.
      import('$lib/services/notification-sound.svelte.js').then(({ startNotificationSound }) => {
        startNotificationSound(account.pubkey);
      });
      // Unread dots for the user's channels and community chats, app-wide.
      import('$lib/groups/joined-unread.svelte.js').then(({ startJoinedUnread }) => {
        startJoinedUnread(account.pubkey);
      });
      // The rail's arrangement, encrypted to the user themselves. Wired here
      // rather than imported by the store so the store keeps no dependency on
      // the signer or the relays.
      Promise.all([
        import('$lib/rail/rail-layout-sync.svelte.js'),
        import('$lib/rail/rail-layout-store.svelte.js')
      ]).then(([sync, store]) => {
        sync.setRailLayoutMirror(store.writeRailLayoutCache);
        store.setRailLayoutPublisher(sync.publishRailLayout);
        sync.initializeRailLayoutSync(account.pubkey);
      });
    } else {
      import('$lib/services/inbox-service.svelte.js').then(({ cleanup }) => {
        cleanup();
      });
      import('$lib/services/wave-service.svelte.js').then(({ cleanupWaveToasts }) => {
        cleanupWaveToasts();
      });
      import('$lib/services/system-notifications.svelte.js').then(({ stopSystemNotifications }) => {
        stopSystemNotifications();
      });
      import('$lib/services/notification-sound.svelte.js').then(({ stopNotificationSound }) => {
        stopNotificationSound();
      });
      import('$lib/groups/joined-unread.svelte.js').then(({ stopJoinedUnread }) => {
        stopJoinedUnread();
      });
      import('$lib/rail/rail-layout-sync.svelte.js').then(({ cleanupRailLayoutSync }) => {
        cleanupRailLayoutSync();
      });
    }
  });
</script>

<svelte:head>
  <link rel="icon" type="image/x-icon" href={runtimeConfig.favicon?.ico || '/favicon.ico'} />
  <link rel="icon" type="image/svg+xml" href={runtimeConfig.favicon?.svg || '/favicon.svg'} />
  <link
    rel="icon"
    type="image/png"
    sizes="32x32"
    href={runtimeConfig.favicon?.png32 || '/favicon-32x32.png'}
  />
  <link
    rel="icon"
    type="image/png"
    sizes="16x16"
    href={runtimeConfig.favicon?.png16 || '/favicon-16x16.png'}
  />
  {#if ownMediaSelector}
    <!-- Lifts the stranger blur (profile page, follower list) for our own server's media. -->
    <svelte:element this={'style'}>
      {`:is(.pf-media-hidden, .stranger-media) :is(img, video):is(${ownMediaSelector}) { filter: none !important; pointer-events: auto !important; }`}
    </svelte:element>
  {/if}
</svelte:head>

<div class="flex h-dvh flex-col overflow-hidden">
  <Navbar hideMobileNavbar={!!getActiveUser() && isOnCommunityRoutes} />
  <!-- Where the mobile navbar (and its status dot) is hidden, connection
    trouble still needs a voice: a strip that only renders while something
    is wrong. -->
  {#if getActiveUser() && isOnCommunityRoutes}
    <div class="lg:hidden">
      <ConnectionStatus variant="strip" />
    </div>
  {/if}
  <!-- Overlay, not flow: a flow progress bar pushed the whole chrome down
    4px on every navigation — visible as a flicker/bump (laoc, 2026-08-17).
    The relative wrapper pins it to the navbar's bottom edge instead. -->
  <div class="relative z-20 h-0">
    {#if $navigating}
      <progress class="progress absolute top-0 left-0 h-1 w-full progress-primary"></progress>
    {/if}
  </div>
  <!-- The running call while no call view is on screen: a strip in the
    flow (not floating), so it never covers a page control (QA 2026-10-02). -->
  {#if groupCall.phase !== 'idle' && groupCall.stageViews === 0}
    {@const CallDock = lazyCallDock.Component}
    {#if CallDock}
      <CallDock />
    {/if}
  {/if}
  <ModalManager />
  <!-- Chrome row: sidebars + main as flex siblings. -->
  <div class="flex min-h-0 flex-1 overflow-hidden">
    {#if getActiveUser() && !isCallLanding}
      {@const CommunitySidebar = lazyCommunitySidebar.Component}
      <!-- lg:contents wrapper keeps the lg:hidden mobile drawer-content branch
           inside CommunitySidebar from rendering as a flex child on mobile. -->
      <div class="hidden lg:contents">
        {#if CommunitySidebar}
          <CommunitySidebar
            currentCommunityId={currentCommunityPubkey}
            currentPath={$page.url.pathname}
            {isDashboardActive}
            onCommunitySelect={handleCommunitySelect}
            onHomeSelect={handleHomeSelect}
          />
        {/if}
      </div>
    {/if}
    {#if pageOwnsNav}
      <!-- The page's own channel column (HostChannelSidebar, or the
        standalone private area's rail) stands here. -->
    {:else if showDashboardNav}
      <DashboardNavSidebar />
    {:else if isInsideCommunity && contentNavData}
      {@const ContentNavSidebar = lazyContentNavSidebar.Component}
      {#if ContentNavSidebar}
        <ContentNavSidebar {...contentNavData} />
      {/if}
    {/if}
    <main
      bind:this={mainElement}
      class="flex min-h-0 flex-1 flex-col overflow-y-auto {showMobileDock
        ? 'pb-[calc(5.75rem+env(safe-area-inset-bottom))] lg:pb-0'
        : ''}"
    >
      {#if festive}
        {@const FestiveLayer = lazyFestiveLayer.Component}
        {#if FestiveLayer}
          <FestiveLayer />
        {/if}
      {/if}
      {#if curatedReady}
        <!-- Route-level error boundary: a page that throws during render
             (e.g. malformed network events) degrades to an inline error card
             instead of killing the whole app. RenderErrorCard resets the
             boundary on retry and on navigation. -->
        <svelte:boundary onerror={(e) => console.error('Route render error:', e)}>
          <!-- Keyed on the session epoch: an account-switch flush (see
               session-flush.js) empties the EventStore, so the current page
               must remount and refetch under the new identity — its loaders
               already ran and are not keyed on the active account. -->
          {#key sessionEpoch.value}
            {@render children?.()}
          {/key}
          {#snippet failed(error, reset)}
            <RenderErrorCard {error} onretry={reset} />
          {/snippet}
        </svelte:boundary>
      {/if}
      <!-- Floating buttons — sticky inside main so they sit at the bottom of the scroll surface.
           `mt-auto` pushes the wrapper to the bottom of the flex column on short pages
           (where sticky degrades to static because there's no overflow); on long pages
           sticky takes over normally. Hidden on views with their own bottom UI (chat, DM). -->
      {#if !hasOwnBottomUI}
        <div class="pointer-events-none sticky bottom-0 z-[60] mt-auto h-0 overflow-visible">
          <div class="pointer-events-auto">
            <ScrollToTopButton />
          </div>
        </div>
      {/if}
    </main>
  </div>
</div>
<PublishStatusToast />
{#if !hasOwnBottomUI && getActiveUser()}
  <GlobalFAB hideButton={pageHasOwnCreateAction} />
{/if}
{#if !hasOwnBottomUI && getActiveUser() && curatedReady}
  {@const TermiAssistant = lazyTermiAssistant.Component}
  {#if TermiAssistant}
    <TermiAssistant />
  {/if}
{/if}
{#if showMobileDock}
  <DashboardBottomTabBar />
{/if}

<!-- Loading overlay with quote — fixed position so it's visible despite parent opacity:0 -->
{#if !curatedReady}
  <div class="fixed inset-0 z-[9999] flex flex-col items-center justify-center gap-6 bg-base-100">
    <ImageWithFallback
      src={runtimeConfig.appLogo || '/icon-192x192.png'}
      alt=""
      width={64}
      height={64}
      fallbackType="generic"
      class="h-16 w-16"
    />
    <div class="loading loading-lg loading-spinner text-primary"></div>
    <figure class="max-w-sm px-4 text-center">
      <blockquote class="text-base-content/60 italic">
        "{loadingQuote.text}"
      </blockquote>
      <figcaption class="mt-2 text-sm text-base-content/40">
        — {loadingQuote.author}
      </figcaption>
    </figure>
  </div>
{/if}
