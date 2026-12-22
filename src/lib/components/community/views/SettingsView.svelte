<script>
  import { getContext } from 'svelte';
  import { SettingsIcon } from '$lib/components/icons';
  import { useRootRoster } from '$lib/groups/root-roster.svelte.js';
  import { isModerator } from '$lib/groups/roles.js';
  import { leaveWholeCommunity } from '$lib/groups/leave-community.js';
  import LeaveCommunityConfirm from '$lib/components/groups/LeaveCommunityConfirm.svelte';
  import { useCommunityMembership } from '$lib/stores/joined-communities-list.svelte.js';
  import { useActiveUser } from '$lib/stores/accounts.svelte';
  import { showToast } from '$lib/helpers/toast';
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { modalStore } from '$lib/stores/modal.svelte.js';
  // Concord submodules imported DIRECTLY (never the barrel) — the convention
  // every Concord call site follows (see AGENTS.md's Concord section).
  import { useConcordCommunity } from '$lib/concord/community.svelte.js';
  import { concordAreaDisplayName } from '$lib/concord/unlinked-areas.js';
  import { detachConcordArea } from '$lib/concord/attach.js';
  import { getCommunitySigner, isCommunityOwner } from '$lib/helpers/community-signer.js';
  import ConcordAreaBadge from '$lib/components/shared/ConcordAreaBadge.svelte';
  import ChannelCreateWizard from '$lib/components/community/channels/ChannelCreateWizard.svelte';
  import AccessTierEditor from '$lib/components/community/settings/AccessTierEditor.svelte';
  import SectionOverridePane from '$lib/components/community/settings/SectionOverridePane.svelte';
  import MembershipPane from '$lib/components/community/settings/MembershipPane.svelte';
  import InviteLinkQr from '$lib/components/community/InviteLinkQr.svelte';
  import { buildCommunityUrl } from '$lib/groups/invite-link.js';
  import CommunityBasicsForm from '$lib/components/community/settings/CommunityBasicsForm.svelte';
  import PublisherWindowPane from '$lib/components/community/settings/PublisherWindowPane.svelte';
  import RemovedContentPane from '$lib/components/community/settings/RemovedContentPane.svelte';
  import { windowSectionKeys } from '$lib/concord/publisher-window.js';
  // Community-type flips (open <-> moderated; closed never transitions) — see
  // docs/protocol/communikey-groups.md and src/lib/groups/community-flips.js.
  import { deriveCommunityType, parseMembershipPointer } from '$lib/groups/community-membership.js';
  import {
    parseConcordPointer,
    withConcordPointer,
    withoutConcordPointer
  } from '$lib/concord/pointer.js';
  import { parseGroupPointers } from '$lib/groups/community-pointer.js';
  import { useCommunityChannels } from '$lib/groups/community-channels.svelte.js';
  import {
    buildFlipToModeratedTags,
    buildFlipToOpenTags,
    communityUpdateTemplate
  } from '$lib/groups/community-flips.js';
  import {
    provisionRootGroup,
    readRootGroupMarker,
    writeRootGroupMarker,
    clearRootGroupMarker
  } from '$lib/groups/provision-root-group.js';
  import { isRelayMembershipRequired } from '$lib/groups/group-management.js';
  import { teardownCommunityGroups } from '$lib/groups/community-teardown.js';
  import { moderatedCreationAvailable } from '$lib/groups/feature.js';
  import { publishCommunityUpdate } from '$lib/helpers/publishCommunityUpdate.js';
  import { getGroupsRelays } from '$lib/helpers/relay-helper.js';
  import { getDisplayName } from 'applesauce-core/helpers';
  import { getCommunityAbout, getCommunityProfileContent } from '$lib/helpers/communityRelays.js';
  import { unique } from '$lib/helpers/unique.js';
  import * as m from '$lib/paraglide/messages';

  let { communityId, communikeyEvent, profileEvent } = $props();

  // Roster role suggestions (Task 8): MembershipPane owns the ONE
  // useRootRoster subscription and reports its role union upward so
  // AccessTierEditor's roleSuggestions doesn't need a second one.
  let roleSuggestions = $state(/** @type {string[]} */ ([]));

  // "Privater Bereich" card (design spec 2026-07-28): owner-only home for the
  // create/attach/detach flows. The Kanäle-tab founding pane stays as a
  // shortcut; this card is the discoverable entry point.
  const getConcord = useConcordCommunity(() => communikeyEvent);
  const concordArea = $derived(getConcord());
  /** @type {'create' | 'detach' | null} */
  let concordOverlay = $state(null);
  let detaching = $state(false);

  const linkedAreaName = $derived.by(() => {
    if (concordArea.community) return concordAreaDisplayName(concordArea.community);
    return concordArea.pointer?.communityId.slice(0, 12) ?? '';
  });

  // Same signer-resolution pattern as ChannelCreateWizard/EditCommunityModal.
  // Shared by the Concord detach flow and the Typ-pane flips below — both
  // sign a rewritten 10222 with the community's own key.
  const communitySigner = $derived.by(() => getCommunitySigner(communikeyEvent?.pubkey));
  // Channels to tear down are DISCOVERED from the relay subtree, not the 10222
  // (they no longer carry `group` pointers). teardownCommunityGroups deletes
  // each + the root and reverts the community to open.
  const getTeardownChannels = useCommunityChannels(() => parseMembershipPointer(communikeyEvent));

  async function handleDetach() {
    if (detaching) return;
    detaching = true;
    try {
      await detachConcordArea({ communikeyEvent, communitySigner });
      showToast(m.concord_settings_detached_toast(), 'success');
      concordOverlay = null;
    } catch (error) {
      console.error('concord: detach failed', error);
      showToast(m.concord_settings_detach_failed(), 'error');
    } finally {
      detaching = false;
    }
  }

  // "Community-Typ" card (design spec Task 6): owner-only open<->moderated
  // flips. Community type is DERIVED from the 10222's pointer tags, never
  // declared — see deriveCommunityType. Closed communities never transition.
  const communityType = $derived(deriveCommunityType(communikeyEvent));
  // GESCHLOSSEN with publisher-gated public sections reads as "Privat mit
  // Schaufenster" — same type, different story to tell.
  const hasWindow = $derived(
    communityType === 'closed' &&
      windowSectionKeys(communikeyEvent?.tags ?? [], communikeyEvent?.pubkey ?? '').length > 0
  );
  // Channel names for the teardown confirm — DISCOVERED from the subtree, with
  // any legacy kind-10222 `group` pointers folded in for old communities.
  const channelNames = $derived.by(() =>
    unique([
      ...getTeardownChannels().channels.map((c) => c.name || c.id),
      ...parseGroupPointers(communikeyEvent).map((pointer) => pointer.name || pointer.id)
    ])
  );

  /** @type {'flip-to-moderated' | 'flip-to-open' | null} */
  let typeOverlay = $state(null);
  let flipping = $state(false);

  // XOR conflict: BOTH a membership and a concord pointer on the 10222 —
  // spec-illegal (fail-opens to "Offen"), reachable via the pre-enforcement
  // area-linking path (laoc tester, 2026-08-17). The owner picks which
  // engine survives; the loser's pointer tags are stripped in one 10222
  // update. Which one is the right choice is a semantic decision only the
  // owner can make, hence two explicit buttons instead of auto-repair.
  const xorConflict = $derived(
    !!parseConcordPointer(communikeyEvent) && !!parseMembershipPointer(communikeyEvent)
  );
  let resolvingConflict = $state(false);

  /** @param {'area' | 'membership'} keep */
  async function resolveConflict(keep) {
    if (resolvingConflict || !communitySigner || !communikeyEvent) return;
    resolvingConflict = true;
    try {
      // keep === 'area': flip-to-open semantics (membership, application AND
      // the now-rosterless access tiers all go — there is no engine left to
      // gate against), then the concord pointer is re-added on top.
      // keep === 'membership': only the concord pointer goes; the roster and
      // its tiers stay intact.
      const concord = parseConcordPointer(communikeyEvent);
      const tags =
        keep === 'area' && concord
          ? withConcordPointer(
              buildFlipToOpenTags(communikeyEvent.tags ?? []),
              concord.communityId,
              concord.relay
            )
          : withoutConcordPointer(communikeyEvent.tags ?? []);
      const template = communityUpdateTemplate(communikeyEvent, tags);
      await publishCommunityUpdate(template, communitySigner);
      showToast(m.community_views_settings_flip_done(), 'success');
    } catch (error) {
      console.error('settings: XOR conflict resolution failed', error);
      showToast(
        m.community_views_settings_flip_failed({
          reason: error instanceof Error ? error.message : String(error)
        }),
        'error'
      );
    } finally {
      resolvingConflict = false;
    }
  }

  function openFlipToModerated() {
    typeOverlay = 'flip-to-moderated';
  }

  function openFlipToOpen() {
    typeOverlay = 'flip-to-open';
  }

  function closeTypeOverlay() {
    if (flipping) return;
    typeOverlay = null;
  }

  async function handleFlipToModerated() {
    if (flipping || !communitySigner || !activeUser) return;
    flipping = true;
    try {
      // Root group provisioning runs with the HUMAN's own signer (same
      // reasoning as CreateCommunityModal's moderated branch), not the
      // community signer — it may be a separate keypair.
      const pointer = await provisionRootGroup({
        relay: getGroupsRelays()[0],
        name: getDisplayName(profileEvent) || 'Community',
        // Seed the root group's 39000 with the community's picture + about
        // (from its kind-0 — same source A7's re-sync uses) so the /c space
        // shows an icon + description in Armada. Read through the dual-shape
        // accessor: profileEvent arrives here as PARSED content from the /c
        // layout, which applesauce's getProfileContent does not unwrap.
        about: getCommunityProfileContent(profileEvent)?.about,
        picture: getCommunityProfileContent(profileEvent)?.picture,
        user: { pubkey: activeUser.pubkey, signer: activeUser.signer },
        existingId: readRootGroupMarker(communityId),
        // Seat the community key on the 39001 too (parity with the wizard):
        // every later metadata re-sync is signed with the community signer,
        // and the relay rejects it unless the community is an admin.
        communityPubkey: communityId
      });
      writeRootGroupMarker(communityId, pointer.id);

      const template = communityUpdateTemplate(
        communikeyEvent,
        buildFlipToModeratedTags(communikeyEvent.tags, pointer)
      );
      await publishCommunityUpdate(template, communitySigner);
      // Marker only cleared once the 10222 actually points at the group —
      // if the publish above fails, re-running the flip must reuse it.
      clearRootGroupMarker(communityId);
      showToast(m.community_views_settings_flip_done(), 'success');
      typeOverlay = null;
    } catch (error) {
      console.error('settings: flip to moderated failed', error);
      showToast(
        isRelayMembershipRequired(error)
          ? m.community_groups_relay_membership_required()
          : m.community_views_settings_flip_failed({
              reason: error instanceof Error ? error.message : String(error)
            }),
        'error'
      );
    } finally {
      flipping = false;
    }
  }

  async function handleFlipToOpen() {
    if (flipping || !communitySigner) return;
    flipping = true;
    try {
      const template = communityUpdateTemplate(
        communikeyEvent,
        buildFlipToOpenTags(communikeyEvent.tags)
      );
      await publishCommunityUpdate(template, communitySigner);
      showToast(m.community_views_settings_flip_done(), 'success');
      typeOverlay = null;
    } catch (error) {
      console.error('settings: flip to open failed', error);
      showToast(
        m.community_views_settings_flip_failed({
          reason: error instanceof Error ? error.message : String(error)
        }),
        'error'
      );
    } finally {
      flipping = false;
    }
  }

  // Destructive teardown (Gefahrenzone): unlike the reversible flip-to-open,
  // this actually DELETES every channel group + the root membership group on
  // the relay (9008), then reverts the 10222. Typed-confirm gated on the
  // community name, mirroring Concord's dissolve.
  let teardownOverlay = $state(false);
  let teardownConfirmText = $state('');
  let tearingDown = $state(false);
  // Pure content read — NOT getProfileContent(): that memoises onto a Symbol
  // on the event, and a cache write from inside a $derived on a Svelte-state
  // proxy throws state_unsafe_mutation (same hazard as getReplaceableAddress /
  // getPublicGroups — see AGENTS.md). getCommunityProfileContent is pure AND
  // dual-shape, so it also works on the layout's parsed profile.
  const teardownExpected = $derived.by(() => {
    let name = '';
    try {
      name = getCommunityProfileContent(profileEvent)?.name ?? '';
    } catch {
      name = '';
    }
    return name || communityId?.slice(0, 12) || '';
  });
  const teardownConfirmed = $derived(teardownConfirmText.trim() === teardownExpected);

  function closeTeardown() {
    if (tearingDown) return;
    teardownOverlay = false;
    teardownConfirmText = '';
  }

  async function handleTeardown() {
    if (tearingDown || !teardownConfirmed || !communitySigner || !activeUser) return;
    tearingDown = true;
    try {
      await teardownCommunityGroups({
        communikeyEvent,
        communitySigner,
        user: { pubkey: activeUser.pubkey, signer: activeUser.signer },
        channels: getTeardownChannels().channels.map((c) => ({ id: c.id, relay: c.relay }))
      });
      showToast(m.community_views_settings_teardown_done(), 'success');
      teardownOverlay = false;
      teardownConfirmText = '';
    } catch (error) {
      console.error('settings: teardown failed', error);
      showToast(
        m.community_views_settings_flip_failed({
          reason: error instanceof Error ? error.message : String(error)
        }),
        'error'
      );
    } finally {
      tearingDown = false;
    }
  }

  // Use the reusable community membership hook with reactive getter
  const getJoined = useCommunityMembership(() => communityId);

  // Get active user for authentication
  const getActiveUser = useActiveUser();
  const activeUser = $derived(getActiveUser());

  // Check if current user is the community owner
  let isOwner = $derived(isCommunityOwner(communikeyEvent?.pubkey));

  // Root-group admins run a moderated community without holding its key, so
  // they get the section-override route into "Inhalte & Rechte". Reuses the
  // layout's roster/override state rather than opening a second subscription.
  const getRootRoster = useRootRoster(() => communikeyEvent);
  // Moderation role, not bare 39001 membership (roles.js isModerator).
  let isRootAdmin = $derived(isModerator(getRootRoster().admins, activeUser?.pubkey));
  /** @type {() => {source: string, author: string | null}} */
  const sectionOverride =
    getContext('sectionOverride') ?? (() => ({ source: 'community', author: null }));
  // Removed-content moderation handle (layout context): who may moderate,
  // the removals that count, and the restore action. Null outside the
  // community layout (tests), which hides the pane.
  /** @type {(() => any) | undefined} */
  const getCommunityModeration = getContext('communityModeration');
  let communityModeration = $derived(getCommunityModeration?.() ?? null);

  // Single description source: the community's kind-0 `about` (see
  // CommunityProfileHero) — the 10222 content is never written by this app.
  let communityAbout = $derived(getCommunityAbout(profileEvent));

  function handleDeleteCommunity() {
    modalStore.openModal('deleteCommunity', {
      communityEvent: communikeyEvent,
      profileEvent
    });
  }

  let isLeaving = $state(false);
  // A moderated community is LEFT, not just unfollowed (issue c379c8ff): the
  // click asks first.
  let leaveConfirmOpen = $state(false);
  const leavesMembership = $derived(communityType === 'moderated');
  // A member who never followed (invite redeemed, follow not written yet)
  // can leave too: the roster seat is the membership.
  const canLeave = $derived(
    getJoined() ||
      (leavesMembership && !!activeUser && !!getRootRoster()?.isMember?.(activeUser.pubkey))
  );

  function handleLeaveClick() {
    if (!activeUser) {
      showToast(m.toast_login_to_leave(), 'error');
      return;
    }
    if (leavesMembership) leaveConfirmOpen = true;
    else leave();
  }

  async function leave() {
    if (isLeaving) return;

    isLeaving = true;
    try {
      const result = await leaveWholeCommunity(communityId, activeUser);
      if (result.success) {
        showToast(
          leavesMembership ? m.groups_leave_sent() : m.toast_community_unfollowed(),
          'success'
        );
        // Redirect to discover page after leaving
        await goto(/** @type {string} */ (resolve('/discover')));
      } else {
        showToast(result.error || m.toast_community_leave_failed(), 'error');
      }
    } catch (error) {
      console.error('Error leaving community:', error);
      showToast(m.toast_generic_error(), 'error');
    } finally {
      isLeaving = false;
      leaveConfirmOpen = false;
    }
  }
</script>

<div>
  <div class="p-6">
    <div class="container mx-auto max-w-4xl">
      <div class="mb-6 flex items-center gap-3">
        <SettingsIcon class_="w-6 h-6 text-primary" />
        <h1 class="text-2xl font-bold">{m.community_views_settings_title()}</h1>
      </div>

      {#if communikeyEvent}
        <!-- ── Profil & Inhalte ──
          Everything the old Edit-Community MODAL held now lives inline:
          no more page -> modal -> profile-modal chain with a lost-changes
          confirm between them (settings redesign, laoc 2026-08-18). -->
        {#if isOwner}
          <h2 class="mb-3 text-xs font-bold tracking-wider text-base-content/50 uppercase">
            {m.community_settings_section_profile()}
          </h2>
          <CommunityBasicsForm {communikeyEvent} />
        {:else if communityAbout}
          <div class="card mb-6 bg-base-100 shadow-xl">
            <div class="card-body">
              <h2 class="mb-2 card-title">{m.community_views_settings_info_title()}</h2>
              <p class="text-base-content/80">{communityAbout}</p>
            </div>
          </div>
        {/if}

        {#if isOwner || (communityType === 'moderated' && activeUser)}
          <h2 class="mt-8 mb-3 text-xs font-bold tracking-wider text-base-content/50 uppercase">
            {m.community_settings_section_access()}
          </h2>
        {/if}

        <!-- Community-Typ (open <-> moderated flips) — owner-only, shown
             independently of Concord's feature flag; closed communities get
             a static hint instead of actions. -->
        {#if isOwner}
          <div class="card mb-6 bg-base-100 shadow-xl" data-testid="settings-type-card">
            <div class="card-body">
              <h2 class="card-title">{m.community_views_settings_type_title()}</h2>
              <p class="flex items-center gap-2 font-semibold">
                {#if communityType === 'open'}
                  {m.community_type_open_title()}
                {:else if communityType === 'moderated'}
                  {m.community_type_moderated_title()}
                {:else if hasWindow}
                  {m.community_type_closed_window_title()}
                {:else}
                  {m.community_type_closed_title()}
                {/if}
                <!-- Engine badge (laoc, 2026-08-18): which protocol carries
                  this type — Concord for private areas, NIP-29 for rosters. -->
                {#if parseConcordPointer(communikeyEvent)}
                  <span class="badge badge-ghost badge-sm" data-testid="type-engine-badge"
                    >Concord</span
                  >
                {:else if communityType === 'moderated'}
                  <span class="badge badge-ghost badge-sm" data-testid="type-engine-badge"
                    >NIP-29</span
                  >
                {/if}
              </p>
              <p class="text-sm text-base-content/70">
                {#if communityType === 'open'}
                  {m.community_type_open_body()}
                {:else if communityType === 'moderated'}
                  {m.community_type_moderated_body()}
                {:else if hasWindow}
                  {m.community_type_closed_window_body()}
                {:else}
                  {m.community_type_closed_body()}
                {/if}
              </p>

              {#if xorConflict}
                <div class="mt-3 rounded-xl border border-warning/40 bg-warning/10 p-4">
                  <p class="text-sm font-semibold">⚠ {m.community_type_conflict_title()}</p>
                  <p class="mt-1 text-sm text-base-content/70">
                    {m.community_type_conflict_body()}
                  </p>
                  <div class="mt-3 flex flex-wrap gap-2">
                    <button
                      class="btn btn-sm btn-neutral"
                      data-testid="settings-conflict-keep-area"
                      disabled={resolvingConflict}
                      onclick={() => resolveConflict('area')}
                    >
                      🔒 {m.community_type_conflict_keep_area()}
                    </button>
                    <button
                      class="btn btn-outline btn-sm"
                      data-testid="settings-conflict-keep-membership"
                      disabled={resolvingConflict}
                      onclick={() => resolveConflict('membership')}
                    >
                      🛡️ {m.community_type_conflict_keep_membership()}
                    </button>
                  </div>
                </div>
              {:else if communityType === 'open'}
                {#if !concordArea.pointer && (moderatedCreationAvailable() || concordArea.enabled)}
                  <!-- The one-of-two expansion chooser (laoc, 2026-08-18):
                    the old stacked layout — a lone dark flip button, a
                    divider, then a text block with two more buttons — never
                    said these are ALTERNATIVES. Two equal option cards with
                    outcome-focused copy (the engine badge covers the tech),
                    and the exclusivity said out loud. -->
                  <div class="mt-4 border-t border-base-300 pt-4">
                    <p class="text-sm font-semibold">{m.community_expand_lead()}</p>
                    <div class="mt-3 grid gap-3 md:grid-cols-2">
                      {#if moderatedCreationAvailable()}
                        <div
                          class="flex flex-col rounded-xl border border-base-300 p-4"
                          data-testid="expand-option-moderated"
                        >
                          <p class="font-semibold">🛡️ {m.community_expand_moderated_title()}</p>
                          <p class="mt-1 flex-1 text-sm text-base-content/70">
                            {m.community_expand_moderated_body()}
                          </p>
                          <p class="mt-2 text-xs text-base-content/50">
                            {m.community_expand_moderated_usecase()}
                          </p>
                          <button
                            class="btn mt-3 btn-outline btn-sm"
                            data-testid="settings-flip-to-moderated"
                            disabled={!activeUser || flipping}
                            onclick={openFlipToModerated}
                          >
                            {m.community_views_settings_flip_to_moderated()}
                          </button>
                          {#if !activeUser}
                            <p class="mt-1 text-xs text-warning">
                              {m.community_views_settings_flip_needs_account()}
                            </p>
                          {/if}
                        </div>
                      {/if}
                      {#if concordArea.enabled}
                        <div
                          class="flex flex-col rounded-xl border border-base-300 p-4"
                          data-testid="expand-option-private"
                        >
                          <p class="font-semibold">🔒 {m.community_expand_private_title()}</p>
                          <p class="mt-1 flex-1 text-sm text-base-content/70">
                            {m.community_expand_private_body()}
                          </p>
                          <p class="mt-2 text-xs text-base-content/50">
                            {m.community_expand_private_usecase()}
                          </p>
                          <button
                            class="btn mt-3 btn-outline btn-sm"
                            data-testid="concord-settings-create"
                            onclick={() => (concordOverlay = 'create')}
                          >
                            {m.concord_settings_create()}
                          </button>
                        </div>
                      {/if}
                    </div>
                    {#if moderatedCreationAvailable() && concordArea.enabled}
                      <p class="mt-2 text-xs text-base-content/60">
                        ⚖ {m.community_expand_xor_hint()}
                      </p>
                    {/if}
                  </div>
                {/if}
              {:else if communityType === 'moderated'}
                <div class="mt-3">
                  <button
                    class="btn btn-outline"
                    data-testid="settings-flip-to-open"
                    disabled={flipping}
                    onclick={openFlipToOpen}
                  >
                    {m.community_views_settings_flip_to_open()}
                  </button>
                </div>
              {/if}

              <!-- Linked private area lives IN the type card now — the
                standalone "Privater Bereich" card carried one redundant
                button and one destructive action (laoc, 2026-08-18); the
                destructive one (detach) moved to the Gefahrenzone. -->
              {#if concordArea.enabled && concordArea.pointer}
                <div
                  class="mt-3 flex items-center gap-3 rounded-xl border border-base-300 p-3"
                  data-testid="type-area-row"
                >
                  <ConcordAreaBadge
                    name={linkedAreaName}
                    communityId={concordArea.pointer.communityId}
                    iconPointer={concordArea.community?.metadata?.icon}
                    class="h-10 w-10"
                  />
                  <div class="min-w-0 flex-1">
                    <p class="truncate font-semibold">{linkedAreaName}</p>
                    <p class="text-xs text-base-content/60">{m.concord_attach_owner_sub()}</p>
                  </div>
                  <span class="badge badge-xs font-bold uppercase badge-accent">Beta</span>
                </div>
              {/if}
            </div>
          </div>
        {/if}

        <!-- Mitglieder & Rollen (Task 8) — moderated-only, mounted for any
             signed-in user (not owner-gated): 39001 admins reach roster
             management + the approvals queue via personal-key NIP-29 ops
             with no community key needed, and the pane itself decides what
             (if anything) to render from its own roster — see there. Reports
             its role union upward so the Inhalte & Rechte editor below can
             suggest the community's actual admin roles. -->
        {#if communityType === 'moderated' && activeUser}
          <MembershipPane
            {communityId}
            {communikeyEvent}
            {profileEvent}
            onRolesChanged={(roles) => (roleSuggestions = roles)}
          />
        {/if}

        <!-- Open community: there is no invite code (anyone follows), so the
             owner's invite is the community page itself — as link + QR for
             flyers and chats. Moderated communities get the code-carrying
             join link inside MembershipPane instead. -->
        {#if isOwner && communityType === 'open'}
          <div class="card mb-6 bg-base-100 shadow-xl" data-testid="settings-share-link-card">
            <div class="card-body">
              <h2 class="card-title">{m.community_share_link_title()}</h2>
              <p class="text-sm text-base-content/70">{m.community_share_link_hint()}</p>
              <InviteLinkQr
                url={buildCommunityUrl(
                  typeof location !== 'undefined' ? location.origin : '',
                  communityId
                )}
                testid="settings-share-link"
              />
            </div>
          </div>
        {/if}

        <!-- Inhalte & Rechte (Task 7) — moderated-only. Two routes to the
             same choices, because they need different signatures: the owner
             edits the 10222 in place, while a root-group admin holds no
             community key and publishes a kind-30223 section override
             instead (src/lib/groups/section-override.js). roleSuggestions
             comes from MembershipPane's roster above (admins' roles +
             'admin' + 'publisher', deduped). -->
        {#if communityType === 'moderated'}
          {#if isOwner}
            <AccessTierEditor {communikeyEvent} {communitySigner} {roleSuggestions} />
          {:else if isRootAdmin}
            <SectionOverridePane
              {communikeyEvent}
              {roleSuggestions}
              overrideAuthor={sectionOverride().author}
            />
          {/if}
        {/if}

        <!-- Moderation: content removed from the community (spec:
             docs/protocol/communikey-groups.md "Removing content"). Owner and
             moderation-role holders; each restores what they removed. -->
        {#if communityModeration?.canModerate}
          <h2 class="mt-8 mb-3 text-xs font-bold tracking-wider text-base-content/50 uppercase">
            {m.community_settings_section_moderation()}
          </h2>
          <RemovedContentPane
            removals={communityModeration.removals}
            {communikeyEvent}
            onRestore={communityModeration.restore}
          />
        {/if}

        <!-- Publisher window (Schaufenster) — owner-only, only when a
          private area is linked (spec: docs/protocol/communikey-groups.md
          "Publisher window"). -->
        {#if isOwner && concordArea.enabled && concordArea.pointer && communityType === 'closed'}
          <!-- Closed only: on "Offen mit privatem Bereich" everyone can
            publish anyway, so a publisher roster gates nothing. -->
          <PublisherWindowPane {communikeyEvent} />
        {/if}

        <!-- ── Mitgliedschaft ── (every signed-in user) -->
        <h2 class="mt-8 mb-3 text-xs font-bold tracking-wider text-base-content/50 uppercase">
          {m.community_settings_section_membership()}
        </h2>
        <div class="card bg-base-100 shadow-xl">
          <div class="card-body">
            <button
              onclick={handleLeaveClick}
              data-testid="settings-leave"
              disabled={isLeaving || !canLeave}
              class="btn w-full btn-outline btn-error"
            >
              {#if isLeaving}
                <span class="loading loading-xs loading-spinner"></span>
                {m.community_views_settings_leaving()}
              {:else if leavesMembership}
                {m.groups_leave_community()}
              {:else}
                {m.community_views_settings_leave_button()}
              {/if}
            </button>
            {#if !leavesMembership}
              <p class="text-center text-xs text-base-content/60">
                {m.community_views_settings_leave_help()}
              </p>
            {/if}
            {#if leaveConfirmOpen}
              <LeaveCommunityConfirm
                busy={isLeaving}
                onConfirm={leave}
                onCancel={() => (leaveConfirmOpen = false)}
              />
            {/if}
          </div>
        </div>

        <!-- ── Gefahrenzone ── -->
        {#if isOwner}
          <div class="card mt-8 border border-error/40 bg-base-100 shadow-xl">
            <div class="card-body">
              <h2 class="mb-2 card-title text-error">
                {m.community_views_settings_danger_title()}
              </h2>
              <p class="mb-4 text-sm text-base-content/70">
                {m.community_views_settings_danger_description()}
              </p>
              {#if concordArea.enabled && concordArea.pointer}
                <button
                  class="btn mb-3 w-full btn-outline btn-error"
                  data-testid="concord-settings-detach"
                  onclick={() => (concordOverlay = 'detach')}
                >
                  {m.concord_settings_detach()}
                </button>
              {/if}
              {#if communityType === 'moderated'}
                <button
                  class="btn mb-3 w-full btn-outline btn-error"
                  data-testid="settings-teardown"
                  onclick={() => (teardownOverlay = true)}
                >
                  {m.community_views_settings_teardown_button()}
                </button>
              {/if}
              <button onclick={handleDeleteCommunity} class="btn w-full btn-outline btn-error">
                {m.community_views_settings_delete_button()}
              </button>
            </div>
          </div>
        {/if}
      {:else}
        <div class="flex items-center justify-center py-12">
          <div class="loading loading-lg loading-spinner text-primary"></div>
        </div>
      {/if}
    </div>
  </div>
</div>

{#if concordOverlay === 'create'}
  <ChannelCreateWizard
    {communikeyEvent}
    communityProfile={profileEvent}
    community={concordArea.community}
    onClose={() => (concordOverlay = null)}
    onCreated={() => {
      concordOverlay = null;
      goto('?view=channels');
    }}
  />
{:else if concordOverlay === 'detach'}
  <!-- Same confirm skeleton as PrivateChannelsView's dissolve dialog. -->
  <div class="modal-open modal" role="dialog">
    <div class="modal-box max-w-sm text-center">
      <h3 class="text-lg font-extrabold">{m.concord_settings_detach_title()}</h3>
      <p class="my-3 text-sm text-base-content/70">
        {m.concord_settings_detach_body({ name: linkedAreaName })}
      </p>
      <div class="modal-action justify-center">
        <button class="btn btn-ghost" onclick={() => (concordOverlay = null)}
          >{m.concord_cancel()}</button
        >
        <button
          class="btn btn-error"
          data-testid="concord-detach-confirm"
          disabled={detaching}
          onclick={handleDetach}>{m.concord_settings_detach_action()}</button
        >
      </div>
    </div>
  </div>
{/if}

{#if typeOverlay === 'flip-to-moderated'}
  <!-- Same confirm skeleton as the Concord detach dialog above. -->
  <div class="modal-open modal" role="dialog">
    <div class="modal-box max-w-sm text-center">
      <h3 class="text-lg font-extrabold">{m.community_views_settings_flip_to_moderated()}</h3>
      <p class="my-3 text-sm text-base-content/70">
        {m.community_views_settings_flip_to_moderated_confirm()}
      </p>
      <div class="modal-action justify-center">
        <button class="btn btn-ghost" disabled={flipping} onclick={closeTypeOverlay}
          >{m.concord_cancel()}</button
        >
        <button
          class="btn btn-primary"
          data-testid="settings-flip-confirm"
          disabled={flipping}
          onclick={handleFlipToModerated}
        >
          {#if flipping}<span class="loading loading-xs loading-spinner"></span>{/if}
          {m.community_views_settings_flip_to_moderated()}
        </button>
      </div>
    </div>
  </div>
{:else if typeOverlay === 'flip-to-open'}
  <div class="modal-open modal" role="dialog">
    <div class="modal-box max-w-sm text-center">
      <h3 class="text-lg font-extrabold">{m.community_views_settings_flip_to_open()}</h3>
      <p class="my-3 text-sm text-base-content/70">
        {channelNames.length > 0
          ? m.community_views_settings_flip_to_open_confirm({ channels: channelNames.join(', ') })
          : m.community_views_settings_flip_to_open_confirm_no_channels()}
      </p>
      <div class="modal-action justify-center">
        <button class="btn btn-ghost" disabled={flipping} onclick={closeTypeOverlay}
          >{m.concord_cancel()}</button
        >
        <button
          class="btn btn-error"
          data-testid="settings-flip-confirm"
          disabled={flipping}
          onclick={handleFlipToOpen}
        >
          {#if flipping}<span class="loading loading-xs loading-spinner"></span>{/if}
          {m.community_views_settings_flip_to_open()}
        </button>
      </div>
    </div>
  </div>
{/if}

{#if teardownOverlay}
  <!-- Destructive teardown: same confirm skeleton, plus a typed-name gate
       (mirrors PrivateChannelsView's dissolve dialog). -->
  <div class="modal-open modal" role="dialog">
    <div class="modal-box max-w-sm text-center">
      <h3 class="text-lg font-extrabold text-error">
        {m.community_views_settings_teardown_title()}
      </h3>
      <p class="my-3 text-sm text-base-content/70">
        {channelNames.length > 0
          ? m.community_views_settings_teardown_body({ channels: channelNames.join(', ') })
          : m.community_views_settings_teardown_body_no_channels()}
      </p>
      <label
        class="mb-3 block text-left text-xs text-base-content/60"
        for="settings-teardown-input"
      >
        {m.community_views_settings_teardown_confirm_label({ name: teardownExpected })}
      </label>
      <input
        id="settings-teardown-input"
        class="input-bordered input mb-2 w-full"
        data-testid="settings-teardown-input"
        bind:value={teardownConfirmText}
        disabled={tearingDown}
        autocomplete="off"
      />
      <div class="modal-action justify-center">
        <button class="btn btn-ghost" disabled={tearingDown} onclick={closeTeardown}
          >{m.concord_cancel()}</button
        >
        <button
          class="btn btn-error"
          data-testid="settings-teardown-confirm"
          disabled={tearingDown || !teardownConfirmed}
          onclick={handleTeardown}
        >
          {#if tearingDown}<span class="loading loading-xs loading-spinner"></span>{/if}
          {m.community_views_settings_teardown_action()}
        </button>
      </div>
    </div>
  </div>
{/if}
