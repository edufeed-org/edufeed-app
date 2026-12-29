<script>
  import { getDisplayName, getProfilePicture } from 'applesauce-core/helpers';
  import {
    parseCommunityMetadata,
    getCommunityAbout,
    getCommunityProfileContent
  } from '$lib/helpers/communityRelays.js';
  import { useCommunityMembership } from '$lib/stores/joined-communities-list.svelte.js';
  import { joinCommunity } from '$lib/helpers/community';
  import { deriveCommunityType } from '$lib/groups/community-membership.js';
  import { useRootRoster } from '$lib/groups/root-roster.svelte.js';
  import { useChannelMetadata } from '$lib/groups/channel-metadata.svelte.js';
  import { channelKey } from '$lib/groups/community-pointer.js';
  import { joinCommunityGroup } from '$lib/groups/join-community-group.js';
  import { isMembershipRefusal } from '$lib/groups/groups.js';
  import { useActiveUser } from '$lib/stores/accounts.svelte';
  import { modalStore } from '$lib/stores/modal.svelte.js';
  import { showToast } from '$lib/helpers/toast';
  import { goto } from '$app/navigation';
  import { page } from '$app/stores';
  import { nip19 } from 'nostr-tools';
  import { getContext } from 'svelte';
  import ProfileAvatar from '$lib/components/shared/ProfileAvatar.svelte';
  import HoverCard from '$lib/components/shared/HoverCard.svelte';
  import ProfileHoverCardContent from '$lib/components/shared/ProfileHoverCardContent.svelte';
  import { resolve } from '$app/paths';
  import { profileLink } from '$lib/helpers/nostrUtils.js';
  import ImageWithFallback from '../../shared/ImageWithFallback.svelte';
  import ProfileImageLicenses from '../../shared/ProfileImageLicenses.svelte';
  import { ChevronRightIcon, LocationIcon } from '$lib/components/icons';
  import * as m from '$lib/paraglide/messages';

  let {
    communityId,
    communikeyEvent,
    profileEvent,
    onNavigateToAbout,
    memberPubkeys = [],
    onMembersClick
  } = $props();

  const MAX_FACEPILE = 3;
  let facepileMembers = $derived(memberPubkeys.slice(0, MAX_FACEPILE));

  const getCommunityWideFormRef = /** @type {() => string | null} */ (
    getContext('communityWideFormRef')
  );

  const getJoined = useCommunityMembership(() => communityId);

  // Moderated (NIP-29 root group) join lane — independent of the kind-30000
  // follow-set join above, per the plan's "following stays independent".
  const getActiveUser = useActiveUser();
  const getRootRoster = useRootRoster(() => communikeyEvent);
  const getRootMetadata = useChannelMetadata(() => {
    const pointer = getRootRoster().pointer;
    return pointer ? [pointer] : [];
  });

  let isJoining = $state(false);
  let requestSent = $state(false);
  let isSendingJoin = $state(false);
  let showInviteInput = $state(false);
  let inviteCode = $state('');
  let isSendingInvite = $state(false);

  // Task A6: a DM invite link carries `?join=<code>` — open
  // the invite-code modal prefilled with it. Redeeming still requires the
  // recipient's explicit submit click below (consent on arrival); this
  // effect never calls handleJoinWithCode itself. Read $page first (so the
  // effect keeps a dependency even on the early-return path — see AGENTS.md
  // "Svelte effect early-return goes dead"), then strip the param via
  // replaceState so a reload doesn't re-open the modal.
  // Logged-out arrival (invite link / QR scanned without an account): the
  // modal opens with a sign-in prompt instead of the input, and the param
  // stays in the URL so the effect re-runs — with the code still prefilled —
  // once the visitor has signed in or created an account.
  $effect(() => {
    const code = $page.url.searchParams.get('join');
    const user = activeUser;
    if (!code) return;
    inviteCode = code;
    showInviteInput = true;
    if (!user) return;
    const url = new URL($page.url);
    url.searchParams.delete('join');
    goto(url, { replaceState: true, noScroll: true, keepFocus: true });
  });

  /** Navigate to the form respond page for join request */
  function handleRequestJoin() {
    const formRef = getCommunityWideFormRef?.();
    if (!formRef) return;
    const parts = formRef.split(':');
    if (parts.length < 3) return;
    const [kindStr, pubkey, ...identifierParts] = parts;
    const kind = parseInt(kindStr, 10);
    const identifier = identifierParts.join(':');
    try {
      const naddr = nip19.naddrEncode({ kind, pubkey, identifier, relays: [] });
      const returnTo = encodeURIComponent($page.url.pathname);
      goto(`/forms/${naddr}/respond?returnTo=${returnTo}&communityId=${communityId}`);
    } catch {
      // fallback to instant join
      handleJoin();
    }
  }

  /** @param {string} [successMessage] toast text — the member's "add to my
   * communities" says that, not "Community folgen ✓" (same follow-set write) */
  async function handleJoin(successMessage = m.communikey_header_join_button() + ' ✓') {
    if (isJoining) return;
    isJoining = true;
    try {
      const result = await joinCommunity(communityId);
      if (result.success) {
        showToast(successMessage, 'success');
      } else {
        showToast(result.error || 'Failed to follow', 'error');
      }
    } catch {
      showToast('An error occurred', 'error');
    } finally {
      isJoining = false;
    }
  }

  /** Report a joinCommunityGroup rejection with the friendliest toast we can. */
  function reportJoinError(/** @type {unknown} */ error) {
    if (isMembershipRefusal(error)) {
      showToast(m.community_join_refused(), 'error');
    } else {
      const reason = /** @type {any} */ (error)?.message ?? String(error);
      showToast(m.community_join_failed({ reason }), 'error');
    }
  }

  /** Bare 9021 join request against the community's root group. */
  async function handleJoinGroup() {
    if (isSendingJoin || !activeUser || !rootPointer) return;
    isSendingJoin = true;
    try {
      await joinCommunityGroup({ pointer: rootPointer, user: activeUser });
      requestSent = true;
      getRootRoster().refresh();
    } catch (error) {
      reportJoinError(error);
    } finally {
      isSendingJoin = false;
    }
  }

  /** 9021 join request carrying an invite code. */
  async function handleJoinWithCode() {
    const code = inviteCode.trim();
    if (isSendingInvite || !activeUser || !rootPointer || !code) return;
    isSendingInvite = true;
    try {
      await joinCommunityGroup({ pointer: rootPointer, code, user: activeUser });
      requestSent = true;
      showInviteInput = false;
      inviteCode = '';
      getRootRoster().refresh();
    } catch (error) {
      reportJoinError(error);
    } finally {
      isSendingInvite = false;
    }
  }

  let displayName = $derived(getDisplayName(profileEvent) || 'Community');
  // A community IS an npub, so its name gets the same hover card as any other
  // identity. ProfileHoverCardContent wants PARSED profile content, and this
  // prop arrives parsed from /c but as a kind-0 event elsewhere — normalise
  // rather than assume (see getCommunityProfileContent's dual-shape note).
  let profileContent = $derived(getCommunityProfileContent(profileEvent));
  let avatarUrl = $derived(getProfilePicture(profileEvent));
  let bannerUrl = $derived(profileEvent?.banner || null);
  // The community's kind-0 `about` is the single description source (cards,
  // discover, OG previews and the NIP-29 39000 all read it). The 10222 event
  // content is NOT a fallback: no app write path ever fills it.
  let description = $derived(getCommunityAbout(profileEvent));
  let location = $derived(parseCommunityMetadata(communikeyEvent).location || '');
  // Community type is derived from the event's pointer tags (never
  // declared) — closed communities have no kind-30000 follow-set join, so
  // the button block is skipped for them entirely.
  let communityType = $derived(deriveCommunityType(communikeyEvent));
  let isClosed = $derived(communityType === 'closed');
  let isModerated = $derived(communityType === 'moderated');

  let activeUser = $derived(getActiveUser());
  let rootPointer = $derived(getRootRoster().pointer);
  let isRosterLoading = $derived(getRootRoster().isLoading);
  let isRosterMember = $derived(!!activeUser && getRootRoster().isMember(activeUser.pubkey));
  // QA C8: two independent relations, each said once in the header.
  // - Member: on the moderated community's NIP-29 root roster — channel
  //   access, joined via 9021 / invite code.
  // - Following: the community is in the account's kind-30000 `communities`
  //   set — the user's own community list (rail). Social, grants nothing.
  // A member who follows shows "Mitglied" only; a member who does not gets a
  // secondary "add to my communities" instead of the newcomer's primary
  // "Community folgen". Semantics and writes are unchanged — the button is
  // the same follow-set join, and only a click publishes it.
  let isMemberHere = $derived(isModerated && !!activeUser && isRosterMember);
  // A moderated non-member also sees the join lane; joining is the primary
  // action there, following the secondary one.
  let showsJoinLane = $derived(isModerated && !!activeUser && !isRosterMember);
  // The root group's own kind:39000 "closed" marker (group-management.js's
  // metadataTags) — distinct from the read-access `private` tag
  // channel-access.js reads. Closed means bare 9021s don't auto-join —
  // but they are STORED (verified live on groups.0xchat.com) and land in
  // the admins' Beitrittsanfragen queue (MembershipPane), so the request
  // button stays offered either way; only its wording flips between
  // instant join and request-for-approval.
  let rootMetadataKey = $derived(rootPointer ? channelKey(rootPointer) : null);
  let rootMetadataEvent = $derived(
    rootMetadataKey ? getRootMetadata().byKey[rootMetadataKey] : null
  );
  // Same lock-direction default as channel-access.js: missing/unloaded
  // metadata counts as CLOSED, never as open.
  let isRootClosed = $derived(
    !rootMetadataEvent ||
      !!rootMetadataEvent.tags?.some((/** @type {string[]} */ t) => t[0] === 'closed')
  );
</script>

<!-- Banner — only when the community actually set one (design: the
     no-banner variant leaves it out and the header sits in flow) -->
{#if bannerUrl}
  <div class="relative overflow-hidden rounded-t-xl">
    <!-- 3:1 like the profile banner: a fixed h-24/h-32 cropped it to a thin strip -->
    <div class="aspect-[3/1] max-h-[min(400px,45vh)] min-h-24 w-full">
      <img
        src={bannerUrl}
        alt=""
        class="h-full w-full object-cover"
        onerror={(e) => {
          const img = /** @type {HTMLImageElement} */ (/** @type {unknown} */ (e.target));
          if (img) img.style.display = 'none';
        }}
      />
    </div>
  </div>
{/if}

<!-- Identity Section. Without a banner the identity row spans the shared
     --community-header-h band and centres in it, so the hero avatar sits on
     the same axis as the sidebar's community header and the icon rail. The
     banner variant keeps its own geometry (the row is pulled up over the
     banner) and makes no alignment claim. -->
<div class="px-4 pb-4">
  <!-- flex-wrap + the name's min width: on a phone the header actions
       (follow, join lane) drop to their own line instead of squeezing the
       community name to nothing (C8 visual check, 390 px). -->
  <div
    class="flex flex-wrap gap-3 {bannerUrl
      ? '-mt-6 items-start'
      : 'min-h-(--community-header-h) items-center'}"
  >
    <!-- Avatar. Same hover card as the name; the link is a mouse convenience
         that duplicates the heading link's destination, so it is kept out of
         the tab order and the a11y tree rather than announcing the same
         profile twice. -->
    <HoverCard fixed>
      {#snippet trigger()}
        <a href={resolve(profileLink(communityId))} aria-hidden="true" tabindex="-1">
          <div class="avatar" data-testid="hero-avatar">
            <div class="w-14 rounded-full ring-2 ring-base-100" class:ring-4={bannerUrl}>
              {#if avatarUrl}
                <ImageWithFallback
                  src={avatarUrl}
                  alt={displayName}
                  size="avatar_lg"
                  class="h-full w-full rounded-full object-cover"
                />
              {:else}
                <div
                  class="flex h-full w-full items-center justify-center bg-primary/20 text-lg font-bold text-primary"
                >
                  {displayName.charAt(0).toUpperCase()}
                </div>
              {/if}
            </div>
          </div>
        </a>
      {/snippet}
      {#snippet content()}
        <ProfileHoverCardContent pubkey={communityId} profile={profileContent} />
      {/snippet}
    </HoverCard>

    <!-- Name + Meta -->
    <div class="min-w-40 flex-1" class:mt-7={bannerUrl}>
      <div class="flex items-center gap-2">
        <!-- The name keeps its heading role; the link lives INSIDE the h2 so
             the community still has a proper page heading. min-w-0 on both
             wrapper and trigger so the h2 can still truncate in the flex row
             now that HoverCard wraps it. -->
        <HoverCard fixed class="relative min-w-0" triggerClass="block min-w-0">
          {#snippet trigger()}
            <h2 class="truncate text-2xl font-extrabold tracking-tight text-base-content">
              <a href={resolve(profileLink(communityId))} class="hover:text-primary">
                {displayName}
              </a>
            </h2>
          {/snippet}
          {#snippet content()}
            <ProfileHoverCardContent pubkey={communityId} profile={profileContent} />
          {/snippet}
        </HoverCard>
        {#if isClosed}
          <div class="badge gap-1 badge-sm badge-neutral">
            {m.community_type_closed_title()}
          </div>
        {/if}
        {#if getJoined() && !isMemberHere}
          <div class="badge gap-1 badge-sm badge-success">
            <svg class="h-3 w-3" fill="currentColor" viewBox="0 0 20 20">
              <path
                fill-rule="evenodd"
                d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                clip-rule="evenodd"
              />
            </svg>
            {m.communikey_header_joined_badge()}
          </div>
        {/if}
        {#if isMemberHere}
          <div class="badge gap-1 badge-sm badge-success" data-testid="member-badge">
            <svg class="h-3 w-3" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
              <path
                fill-rule="evenodd"
                d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z"
                clip-rule="evenodd"
              />
            </svg>
            {m.community_join_member()}
          </div>
        {/if}
      </div>
    </div>

    <!-- Closed communities: no kind-30000 follow join, just the hint -->
    {#if isClosed}
      <div class:mt-7={bannerUrl}>
        <span class="text-sm text-base-content/60">{m.community_hero_closed_hint()}</span>
      </div>
    {:else if !getJoined() && isMemberHere}
      <!-- A member who does not follow (C8): add it to their own list —
           secondary, and worded as what it does, not as joining. -->
      <div class:mt-7={bannerUrl}>
        <button
          onclick={() => handleJoin(m.community_member_follow_done())}
          disabled={isJoining}
          class="btn btn-outline btn-sm"
          title={m.community_member_follow_hint()}
          data-testid="member-follow-button"
        >
          {#if isJoining}
            <span class="loading loading-xs loading-spinner"></span>
          {:else}
            {m.community_member_follow_button()}
          {/if}
        </button>
      </div>
    {:else if !getJoined()}
      <!-- Follow button (non-followers). Secondary beside a moderated
           community's join lane, which is the primary action there. -->
      <div class:mt-7={bannerUrl}>
        {#if getCommunityWideFormRef?.()}
          <button onclick={handleRequestJoin} class="btn btn-sm btn-primary">
            {m.community_request_join()}
          </button>
        {:else}
          <button
            onclick={() => handleJoin()}
            disabled={isJoining}
            class="btn btn-sm {showsJoinLane ? 'btn-outline' : 'btn-primary'}"
          >
            {#if isJoining}
              <span class="loading loading-xs loading-spinner"></span>
            {:else}
              {m.communikey_header_join_button()}
            {/if}
          </button>
        {/if}
      </div>
    {/if}

    <!-- Moderated (NIP-29) root-group join lane — independent of the
         kind-30000 follow above. Invite-code (+ bare 9021 while the root
         group is open) is THE join path — the structured application form
         was removed as YAGNI (laoc, 2026-08-18). Held back entirely while
         the roster is still loading: isMember() defaults false until the
         first roster event arrives, so rendering join affordances before
         then would flash them at an actual member. -->
    {#if isModerated && activeUser && !isRosterMember}
      <div class:mt-7={bannerUrl}>
        {#if isRosterLoading}
          <span class="loading loading-xs loading-spinner text-base-content/40"></span>
        {:else}
          <div class="flex flex-col items-end gap-1">
            {#if requestSent}
              <!-- Pending message stays alongside the invite-code affordance,
                   not instead of it: redeeming a code is always legitimate
                   even after a bare 9021 is already outstanding. -->
              <span class="text-sm text-base-content/60">{m.community_join_pending()}</span>
            {:else}
              <!-- Open root: the relay adds you on the spot. Closed root:
                   the 9021 lands in the admins' Beitrittsanfragen queue —
                   say "anfragen", not "beitreten". -->
              <button
                onclick={handleJoinGroup}
                disabled={isSendingJoin}
                class="btn btn-sm btn-primary"
                data-testid="join-request-button"
              >
                {#if isSendingJoin}
                  <span class="loading loading-xs loading-spinner"></span>
                {:else}
                  {isRootClosed ? m.community_join_request() : m.community_join_group()}
                {/if}
              </button>
            {/if}
            <button
              onclick={() => (showInviteInput = true)}
              class="btn btn-ghost btn-sm"
              data-testid="invite-code-open"
            >
              {m.community_join_invite_toggle()}
            </button>
          </div>
        {/if}
      </div>
    {/if}
  </div>

  <!-- Member Facepile -->
  {#if memberPubkeys.length > 0}
    <button
      class="mt-1 flex items-center gap-1.5 text-sm hover:text-primary"
      onclick={onMembersClick}
    >
      <div class="avatar-group -space-x-2">
        {#each facepileMembers as pubkey (pubkey)}
          <ProfileAvatar {pubkey} size="xs" class="ring-2 ring-base-100" />
        {/each}
      </div>
      <span class="text-base-content/60"
        >{memberPubkeys.length === 1
          ? m.community_members_count_one()
          : m.community_members_count({ count: memberPubkeys.length })}</span
      >
      <ChevronRightIcon class_="h-3.5 w-3.5 text-base-content/40" />
    </button>
  {/if}

  <!-- Description (truncated) -->
  {#if description}
    <p class="mt-2 line-clamp-2 text-sm text-base-content/70 lg:line-clamp-1">
      {description}
    </p>
    {#if description.length > 100 && onNavigateToAbout}
      <button onclick={onNavigateToAbout} class="mt-1 text-sm text-primary hover:underline">
        {m.community_profile_hero_more()}
      </button>
    {/if}
  {/if}

  {#if location}
    <p class="mt-1 flex items-center gap-1 text-sm text-base-content/60">
      <LocationIcon class_="h-3.5 w-3.5 shrink-0" />
      <span>{location}</span>
    </p>
  {/if}

  <!-- Picture/banner license attestations (issue 1ff3b524): read from the
       normalised profile content, which is right in both shapes /c hands us. -->
  <ProfileImageLicenses
    picture={profileContent?.picture}
    banner={profileContent?.banner}
    class="mt-2"
  />
</div>

{#if showInviteInput}
  <!-- Small modal instead of a cramped inline input (laoc, 2026-08-19) —
    same modal grammar as the app's other confirm dialogs. -->
  <div class="modal-open modal" role="dialog">
    <div class="modal-box max-w-sm">
      <h3 class="text-lg font-extrabold">{m.community_join_invite_toggle()}</h3>
      {#if !activeUser}
        <p class="my-3 text-sm text-base-content/70" data-testid="invite-code-login-hint">
          {m.community_join_invite_login_hint()}
        </p>
        <div class="modal-action">
          <button
            class="btn btn-ghost"
            onclick={() => {
              showInviteInput = false;
            }}
          >
            {m.common_cancel()}
          </button>
          <button
            class="btn btn-primary"
            data-testid="invite-code-login"
            onclick={() => {
              showInviteInput = false;
              modalStore.openModal('login');
            }}
          >
            {m.community_join_invite_login_button()}
          </button>
        </div>
      {:else}
        <p class="my-3 text-sm text-base-content/70">{m.community_join_invite_lead()}</p>
        <input
          type="text"
          bind:value={inviteCode}
          placeholder={m.community_join_invite_placeholder()}
          aria-label={m.community_join_invite_placeholder()}
          class="input-bordered input w-full"
          data-testid="invite-code-input"
        />
        <div class="modal-action">
          <button
            class="btn btn-ghost"
            onclick={() => {
              showInviteInput = false;
              inviteCode = '';
            }}
          >
            {m.common_cancel()}
          </button>
          <button
            onclick={handleJoinWithCode}
            disabled={isSendingInvite || !inviteCode.trim()}
            class="btn btn-primary"
            data-testid="invite-code-submit"
          >
            {#if isSendingInvite}
              <span class="loading loading-xs loading-spinner"></span>
            {/if}
            {m.community_join_invite_submit()}
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}
