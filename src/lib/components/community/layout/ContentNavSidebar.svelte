<script>
  import {
    HomeIcon,
    ChatIcon,
    CalendarIcon,
    SettingsIcon,
    WikipediaIcon,
    GraduationCapIcon,
    KanbanIcon,
    ScrollTextIcon,
    ForumIcon,
    BookmarkShareIcon,
    PollIcon,
    LockIcon,
    LockOpenIcon,
    PeopleIcon,
    StarIcon,
    ChannelsIcon
  } from '$lib/components/icons';
  import { splitFavouriteRows } from '$lib/groups/channel-sections.js';
  import {
    readFavouriteChannels,
    toggleFavouriteChannel
  } from '$lib/groups/favourite-channels.svelte.js';
  import { useConcordCommunity } from '$lib/concord/community.svelte.js';
  import { parseGroupPointers } from '$lib/groups/community-pointer.js';
  import { communityNavTabIds, buildSidebarZones } from './community-nav.js';
  import { areaUnreadState, channelUnreadState } from '$lib/concord/notifications.svelte.js';
  import {
    getSelectedConcordChannel,
    selectConcordChannel,
    requestChannelCreate
  } from '$lib/concord/active-channel.svelte.js';
  import { channelKey } from '$lib/groups/community-pointer.js';
  import {
    selectGroupChannel,
    getSelectedGroupChannel,
    requestChannelList
  } from '$lib/groups/group-channel-selection.svelte.js';
  import { hasUnreadChannelMention } from '$lib/groups/channel-mentions.svelte.js';
  import { channelUnread, chatUnread } from '$lib/groups/joined-unread.svelte.js';
  import ConcordUnreadDot from '$lib/components/shared/ConcordUnreadDot.svelte';
  import ChannelRailRow from '../channels/ChannelRailRow.svelte';
  import ChannelCallRoster from '$lib/components/groups/call/ChannelCallRoster.svelte';
  import ChannelCallStart from '$lib/components/groups/call/ChannelCallStart.svelte';
  import { useMyGroupPointers } from '$lib/groups/my-groups.svelte.js';
  import { probeRelayAvSupport } from '$lib/groups/livekit.js';
  import { unique } from '$lib/helpers/unique.js';
  import { isCommunityOwner } from '$lib/helpers/community-signer.js';
  import { useActiveUser } from '$lib/stores/accounts.svelte';
  import * as m from '$lib/paraglide/messages';

  let {
    selectedContentType = $bindable(),
    onContentTypeSelect,
    communitySelected = true,
    communityProfile = /** @type {any} */ (null),
    communityPubkey: _communityPubkey = /** @type {string | null} */ (null),
    restrictedTabs = /** @type {Set<string>} */ (new Set()),
    accessibleTabs = /** @type {Set<string>} */ (new Set()),
    communityEvent = /** @type {any} */ (null),
    channelRows = /** @type {import('$lib/groups/community-channel-rows.js').ChannelRow[]} */ ([]),
    isMember = false,
    isRootAdmin = false
  } = $props();

  import { getProfilePicture } from 'applesauce-core/helpers';
  import ImageWithFallback from '../../shared/ImageWithFallback.svelte';

  const getConcord = useConcordCommunity(() => communityEvent);
  const concordCommunityId = $derived(getConcord().pointer?.communityId);
  const concordAreaFlags = $derived(areaUnreadState(concordCommunityId));
  const isOwner = $derived(isCommunityOwner(communityEvent?.pubkey));
  // Owner-UI appears because a key in THIS BROWSER holds the community —
  // possibly a different account than the active one (community-signer.js's
  // deliberate rule). The chip makes that legible instead of confusing:
  // "why do I see admin controls?" (laoc, 2026-08-17, option C).
  const getActiveUserForChip = useActiveUser();
  const managesViaKey = $derived(
    isOwner && getActiveUserForChip()?.pubkey !== communityEvent?.pubkey
  );

  let communityDisplayName = $derived(
    communityProfile?.name || communityProfile?.display_name || 'Community'
  );
  let communityAvatarUrl = $derived(getProfilePicture(communityProfile));

  /** @type {Record<string, any>} */
  const iconMap = {
    home: HomeIcon,
    chat: ChatIcon,
    calendar: CalendarIcon,
    learning: GraduationCapIcon,
    boards: KanbanIcon,
    articles: ScrollTextIcon,
    forum: ForumIcon,
    wikis: WikipediaIcon,
    'social-bookmarks': BookmarkShareIcon,
    polls: PollIcon,
    settings: SettingsIcon,
    members: PeopleIcon,
    channels: ChannelsIcon
  };

  /** @type {Record<string, () => string>} */
  const labelMap = {
    home: () => m.community_layout_bottom_tab_bar_home(),
    chat: () => m.community_layout_bottom_tab_bar_chat(),
    calendar: () => m.community_layout_bottom_tab_bar_calendar(),
    learning: () => m.community_layout_bottom_tab_bar_learning(),
    boards: () => m.community_layout_bottom_tab_bar_boards(),
    articles: () => m.community_layout_bottom_tab_bar_articles(),
    forum: () => m.community_layout_bottom_tab_bar_forum(),
    wikis: () => m.community_wikis_title(),
    'social-bookmarks': () => m.community_layout_bottom_tab_bar_social_bookmarks(),
    polls: () => m.community_layout_bottom_tab_bar_polls(),
    settings: () => m.community_layout_bottom_tab_bar_settings(),
    members: () => m.community_members_title(),
    channels: () => m.concord_tab_label()
  };

  // Tab ids (same rule CommunitySectionNav uses — see communityNavTabIds' doc
  // comment) feed buildSidebarZones, which splits them into the sidebar's
  // two zones + footer and filters/dedupes channelRows for the current
  // viewer. The 'channels' tab id itself is dropped by buildSidebarZones —
  // on desktop the Kanäle zone replaces it; CommunitySectionNav keeps it via its
  // own call to communityNavTabIds.
  let zones = $derived.by(() => {
    const concord = getConcord();
    const tabIds = communityNavTabIds({
      communityEvent,
      concordEnabled: concord.enabled,
      pointer: concord.pointer,
      isMember: concord.membership === 'member',
      // Second source for the same tab, and not Concord: a community
      // extended by NIP-29 groups has none of the Concord inputs above.
      hasGroupChannels: parseGroupPointers(communityEvent).length > 0
    });
    return buildSidebarZones({ tabs: tabIds, channelRows, isMember, isOwner, isRootAdmin });
  });

  // Starred channels float into their own section above the list. Local
  // per-device state (favourite-channels.svelte.js) — reads are reactive via
  // the store's version counter, so a toggle re-splits immediately.
  const favouritePubkey = $derived(getActiveUserForChip()?.pubkey);
  const kanaeleSections = $derived(
    splitFavouriteRows(zones.kanaele, readFavouriteChannels(favouritePubkey))
  );

  /**
   * @param {string} id
   * @returns {{id: string, label: string, icon: any}}
   */
  function tabRow(id) {
    return { id, label: labelMap[id]?.() ?? id, icon: iconMap[id] ?? ChatIcon };
  }

  /**
   * Handle content type selection
   * @param {string} type
   * @param {string} [channelId]
   */
  function handleContentTypeClick(type, channelId) {
    if (onContentTypeSelect) {
      onContentTypeSelect(type, channelId);
    }
  }

  /**
   * A Concord row click. The shared selection is set directly at the click
   * source so the row always drives the channel that ends up rendered,
   * independent of PrivateChannelsView's deep-link effect (bug history:
   * review of 187b4c0b, critical 1 — the old one-shot seeding guard could
   * permanently swallow later clicks). The channel id also rides along to
   * the layout's navigation so it lands in ?channel= and the room is
   * shareable as a URL.
   * @param {string} channelId
   */
  function selectConcordRow(channelId) {
    if (concordCommunityId) selectConcordChannel(concordCommunityId, channelId);
    handleContentTypeClick('channels', channelId);
  }

  /**
   * A NIP-29 row click — same shape as selectConcordRow, against the group
   * selection store (keyed by the communikey pubkey). The chat renders in
   * the community pane; the standalone /groups route is for directory
   * browsing only (see group-channel-selection.svelte.js).
   * @param {{id: string, relay: string}} pointer
   */
  function selectGroupRow(pointer) {
    const key = channelKey(pointer);
    if (key && communityEvent?.pubkey) selectGroupChannel(communityEvent.pubkey, key);
    // The id lands in ?channel= (via the layout's handleContentTypeSelect) so
    // the selected room is linkable — same shape as selectConcordRow above.
    handleContentTypeClick('channels', pointer.id);
  }

  /**
   * The KANÄLE heading itself opens the channel OVERVIEW pane:
   * PrivateChannelsView renders ChannelOverview only while no channel is
   * selected, so clearing the group selection here is what actually gets the
   * user there once a channel was ever picked. Concord has no overview pane
   * (its view falls back to the first channel), so its selection is left
   * alone — the click still lands on the channels view.
   */
  function openChannelOverview() {
    requestChannelList(communityEvent?.pubkey);
    handleContentTypeClick('channels');
  }

  /**
   * A channel row's key is untrusted network-derived data (pointer id/relay,
   * or a Concord channel_id) and may contain characters a data-testid must
   * not — collapse anything that isn't alphanumeric to a dash.
   * @param {string} key
   */
  function rowTestId(key) {
    return `nav-channel-row-${key.replace(/[^a-zA-Z0-9]/g, '-')}`;
  }

  // The per-channel notification bell that used to sit in this zone header
  // is gone: system notifications are one app-wide, per-device opt-in on
  // /settings (shared with DM and inbox toasts) — see notification-permission.
  // Area exists but hasn't caught up to the relay tip ('idle' pre-sync,
  // 'syncing' during; only 'live' means the row list is complete) — shown as
  // a small spinner in the zone header so an empty-looking zone right after
  // boot/accept reads as "loading", not "no channels".
  const concordSyncing = $derived.by(() => {
    const concord = getConcord();
    return !!concord.community && (concord.phase === 'syncing' || concord.phase === 'idle');
  });

  // The row makes room on hover for the buttons beside it (favourite star,
  // call button), one 1.75rem slot each, so they never sit on the row's own
  // badges. A starred row keeps the star's slot all the time.
  /** @param {boolean} starred @param {boolean} av */
  function railRowPadding(starred, av) {
    const star = !!favouritePubkey;
    if (star && av)
      return (starred ? 'pr-7 ' : '') + 'group-focus-within/ch:pr-14 group-hover/ch:pr-14';
    if (star) return starred ? 'pr-7' : 'group-focus-within/ch:pr-7 group-hover/ch:pr-7';
    return av ? 'group-focus-within/ch:pr-7 group-hover/ch:pr-7' : '';
  }

  // The call button of a member-only channel is for its members: anyone else
  // would get the camera check and then the relay's refusal.
  const getMyGroups = useMyGroupPointers();
  const myGroupIds = $derived(new Set(getMyGroups().map((p) => p.id)));
  // A channel without calls yet: an admin OF THAT CHANNEL can switch them on
  // and start one in the same click, as the channel's own header offers —
  // when the relay hosts calls at all (probed once per relay, only for an
  // admin). Administering the community is not enough: the relay wants the
  // role in the channel itself.
  /** @type {string[]} */
  let avRelays = $state.raw([]);
  /** @type {string[]} plain on purpose: bookkeeping, nothing renders from it */
  const probedRelays = [];
  const myModeratedIds = $derived(
    new Set(
      getMyGroups()
        .filter((p) => p.moderator)
        .map((p) => p.id)
    )
  );
  $effect(() => {
    if (myModeratedIds.size === 0) return;
    const relays = unique(
      /** @type {any[]} */ (channelRows)
        .filter((r) => r.source === 'group' && !r.av)
        .map((r) => r.pointer.relay)
    );
    for (const relay of relays) {
      // Once per relay: the probe forgets a "no", and this effect re-runs
      // whenever the rows change.
      if (probedRelays.includes(relay)) continue;
      probedRelays.push(relay);
      probeRelayAvSupport(relay).then((ok) => {
        if (ok) avRelays = [...avRelays, relay];
      });
    }
  });
  /** @param {any} row */
  const callEnableable = (row) =>
    row.source === 'group' &&
    !row.av &&
    myModeratedIds.has(row.pointer.id) &&
    avRelays.includes(row.pointer.relay);
  /** @param {any} row */
  const callStartable = (row) =>
    callEnableable(row) ||
    (row.source === 'group' && row.av === true && (!row.locked || myGroupIds.has(row.pointer.id)));
</script>

{#snippet tabButton(
  /** @type {{id: string, label: string, icon: any}} */ type,
  /** @type {string} */ testid
)}
  {@const isActive = selectedContentType === type.id}
  {@const Icon = type.icon}
  <!-- The access badge trails at the row's right edge (Armada's rail
    pattern, laoc 2026-08-17) — a superscript lock floating over the label
    read as misalignment, not as a badge. -->
  <button
    data-testid={testid}
    onclick={() => handleContentTypeClick(type.id)}
    class="flex w-full items-center gap-3 rounded-lg px-4 py-3 transition-all duration-200 {isActive
      ? 'bg-primary text-primary-content'
      : 'hover:bg-base-300/60'}"
  >
    <Icon class_="w-5 h-5" title="" />
    <span class="min-w-0 flex-1 truncate text-left text-sm font-medium">{type.label}</span>
    {#if type.id === 'chat' && !isActive}
      <ConcordUnreadDot unread={chatUnread(communityEvent?.pubkey)} />
    {/if}
    {#if restrictedTabs.has(type.id)}
      {#if accessibleTabs.has(type.id)}
        <span class="shrink-0" title={m.community_content_tab_access_granted()}>
          <LockOpenIcon class_="w-3 h-3 text-success" />
        </span>
      {:else}
        <span class="shrink-0 opacity-60" title={m.community_content_tab_restricted()}>
          <LockIcon class_="w-3 h-3" />
        </span>
      {/if}
    {/if}
  </button>
{/snippet}

<!-- Desktop: Flex sibling in chrome row -->
<div
  data-testid="content-nav-sidebar"
  class="hidden w-(--sidebar-nav-w) flex-col overflow-y-auto bg-base-200 lg:flex"
>
  {#if !communitySelected}
    <div
      class="flex h-full flex-col items-center justify-center p-6 text-center text-base-content/60"
    >
      <p class="text-sm">{m.community_layout_content_nav_select_community()}</p>
    </div>
  {:else}
    {#if communityProfile}
      {@const isHomeActive = selectedContentType === 'home'}
      <button
        type="button"
        data-testid="nav-header-home"
        onclick={() => handleContentTypeClick('home')}
        class="flex h-(--community-header-h) w-full items-center gap-3 px-4 text-left transition-all duration-200 {isHomeActive
          ? 'bg-primary text-primary-content'
          : 'hover:bg-base-300/60'}"
      >
        <div class="avatar">
          <div class="w-9 rounded-full ring-1 ring-base-300">
            <ImageWithFallback
              src={communityAvatarUrl}
              alt={communityDisplayName}
              fallbackType="community"
              size="avatar_md"
              class="h-full w-full rounded-full object-cover"
            />
          </div>
        </div>
        <span class="truncate text-sm font-semibold">{communityDisplayName}</span>
      </button>
      {#if managesViaKey}
        <div
          class="mx-4 mb-1 rounded-lg bg-base-300/50 px-4 py-1.5 text-[0.7rem] text-base-content/60"
          data-testid="manager-chip"
          title={m.community_manager_chip_hint()}
        >
          ⚙ {m.community_manager_chip()}
        </div>
      {/if}
    {/if}

    <nav class="menu w-full space-y-1 p-4 pb-0">
      <div
        data-testid="nav-zone-inhalte"
        class="px-4 pb-1 text-xs font-semibold text-base-content/50 uppercase"
      >
        {m.community_nav_inhalte()}
      </div>
      {#each zones.inhalte as id (id)}
        {@render tabButton(tabRow(id), `content-nav-${id}`)}
      {/each}
    </nav>

    {#if zones.kanaele.length > 0 || zones.showLockHint || zones.showCreateEntry || concordSyncing}
      <nav class="menu w-full space-y-1 p-4 pt-2">
        <div
          data-testid="nav-zone-kanaele"
          class="flex items-center gap-1.5 px-4 pb-1 text-xs font-semibold text-base-content/50 uppercase"
        >
          <button
            data-testid="nav-kanaele-overview"
            class="cursor-pointer uppercase transition-colors hover:text-base-content"
            title={m.community_nav_kanaele_overview_title()}
            onclick={openChannelOverview}
          >
            {m.community_nav_kanaele()}
          </button>
          <ConcordUnreadDot
            unread={concordAreaFlags.unread}
            mentioned={concordAreaFlags.mentioned}
          />
          {#if concordSyncing}
            <span
              class="loading loading-xs loading-spinner text-base-content/40"
              data-testid="nav-kanaele-syncing"
              title={m.concord_sync_title()}
            ></span>
          {/if}
        </div>
        {#snippet kanaeleRow(/** @type {any} */ row, /** @type {boolean} */ starred)}
          <!-- Star OVERLAYS the row's right edge (never nested inside it —
            nested interactive): the row keeps its full width until
            hover/focus, then pads right so the fading-in star doesn't cover
            the trailing badges (laoc, 2026-09-01). A starred row keeps the
            star and its padding permanently. w-full is load-bearing:
            .menu is a WRAPPED column flex, so items size to their content
            instead of stretching — without it a long channel name grows the
            row past the rail and the star lands behind a horizontal scroll. -->
          <div class="group/ch relative w-full min-w-0">
            <div
              class="w-full min-w-0 transition-[padding] duration-150 {railRowPadding(
                starred,
                callStartable(row)
              )}"
            >
              {#if row.source === 'concord'}
                {@const flags = channelUnreadState(concordCommunityId, row.channel_id)}
                <ChannelRailRow
                  symbol={row.symbol}
                  name={row.name}
                  locked={row.locked}
                  testid={rowTestId(row.key)}
                  active={selectedContentType === 'channels' &&
                    getSelectedConcordChannel(concordCommunityId) === row.channel_id}
                  dimmed={!row.accessible}
                  bold={flags.unread}
                  onclick={() => selectConcordRow(row.channel_id)}
                >
                  {#snippet trailing()}
                    <ConcordUnreadDot unread={flags.unread} mentioned={flags.mentioned} />
                  {/snippet}
                </ChannelRailRow>
              {:else}
                <ChannelRailRow
                  testid={rowTestId(row.key)}
                  symbol={row.symbol}
                  name={row.name}
                  locked={row.locked}
                  active={selectedContentType === 'channels' &&
                    getSelectedGroupChannel(communityEvent?.pubkey) === channelKey(row.pointer)}
                  dimmed={row.pending}
                  worldReadable={row.worldReadable}
                  hidden={row.hidden === true}
                  onclick={() => selectGroupRow(row.pointer)}
                >
                  {#snippet trailing()}
                    <!-- dot: a new message (joined-unread); "@": the inbox knows a mention -->
                    <ConcordUnreadDot
                      unread={channelUnread(row.pointer)}
                      mentioned={hasUnreadChannelMention(row.pointer?.id)}
                    />
                  {/snippet}
                </ChannelRailRow>
              {/if}
            </div>
            {#if callStartable(row)}
              <ChannelCallStart
                pointer={row.pointer}
                name={row.name}
                onOpen={() => selectGroupRow(row.pointer)}
                enableFirst={callEnableable(row)}
                class_={favouritePubkey ? 'right-7' : 'right-0.5'}
              />
            {/if}
            {#if favouritePubkey}
              <button
                type="button"
                class="btn absolute top-1/2 right-0.5 btn-square -translate-y-1/2 btn-ghost transition-opacity btn-xs {starred
                  ? 'text-accent'
                  : 'pointer-events-none opacity-0 group-hover/ch:pointer-events-auto group-hover/ch:opacity-100 focus:pointer-events-auto focus:opacity-100'}"
                data-testid="channel-favourite-toggle"
                aria-pressed={starred}
                title={starred
                  ? m.groups_channel_favourite_remove()
                  : m.groups_channel_favourite_add()}
                aria-label={starred
                  ? m.groups_channel_favourite_remove()
                  : m.groups_channel_favourite_add()}
                onclick={() => toggleFavouriteChannel(favouritePubkey, row.key)}
              >
                <StarIcon class_="w-4 h-4" filled={starred} title="" />
              </button>
            {/if}
          </div>
          {#if row.source === 'group' && row.av}
            <ChannelCallRoster
              pointer={row.pointer}
              name={row.name}
              onOpen={() => selectGroupRow(row.pointer)}
            />
          {/if}
        {/snippet}
        {#if kanaeleSections.favourites.length > 0}
          <div
            data-testid="nav-zone-favoriten"
            class="px-4 pt-1 pb-0.5 text-[0.65rem] font-semibold tracking-wider text-base-content/40 uppercase"
          >
            {m.groups_rail_favourites()}
          </div>
          {#each kanaeleSections.favourites as row (row.key)}
            {@render kanaeleRow(row, true)}
          {/each}
          <div class="my-1 border-t border-base-content/10"></div>
        {/if}
        {#each kanaeleSections.rest as row (row.key)}
          {@render kanaeleRow(row, false)}
        {/each}
        {#if zones.showCreateEntry}
          <!-- The owner's/root admin's desktop path to channel creation —
            the view's own rail is mobile-only since the double-sidebar
            cleanup. -->
          <button
            data-testid="nav-channels-create"
            onclick={() => {
              requestChannelCreate();
              handleContentTypeClick('channels');
            }}
            class="flex items-center gap-2 rounded-lg border border-dashed border-base-content/25 px-4 py-2 text-sm text-base-content/70 transition-all duration-200 hover:bg-base-300/60"
          >
            + {m.concord_new_channel()}
          </button>
        {/if}
        {#if zones.showLockHint}
          <!-- Same inset grammar as the rows above (px-4 + w-5 glyph column
            + gap-3), so the hint's text sits exactly under the row labels
            instead of floating at its own indent (laoc, 2026-08-19). -->
          <p
            data-testid="nav-lock-hint"
            class="flex items-center gap-3 px-4 py-2 text-xs text-base-content/50"
          >
            <span class="w-5 shrink-0" aria-hidden="true"></span>
            <span>{m.community_nav_lock_hint()}</span>
          </p>
        {/if}
      </nav>
    {/if}

    <!-- `w-full` is load-bearing: DaisyUI's `.menu` is `width: fit-content`,
      so without it the footer shrinks to its widest label and the rows stop
      matching the INHALTE ones above. -->
    <nav class="menu mt-auto w-full space-y-1 p-4">
      {#each zones.footer as id (id)}
        {@render tabButton(tabRow(id), `nav-footer-${id}`)}
      {/each}
    </nav>
  {/if}
</div>
