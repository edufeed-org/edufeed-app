<!--
  MeetingCard — a scheduled meeting (NIP-52 kind 31923 with one group-id `h`
  tag) inside a NIP-29 channel's timeline, below the chat bubble's header.

  The phase (upcoming / joinable / running / past) is re-evaluated every 30 s.
  "Beitreten" is the channel's own call join (`onJoin`, from GroupChat) —
  active from 15 minutes before the start, and after the end only while the
  channel's call still runs (canJoinMeetingNow, shared with the bar). The
  Everyone gets "Link kopieren": this channel's link plus `?meeting=`, which
  opens the channel on this card, focused (join row, login hint). The
  organiser also gets "Gast-Link kopieren": the link is rebuilt from the meeting's
  pass (self-encrypted code, listed by GroupChat), so it works on any of the
  organiser's devices. "Bearbeiten" (author only) hands the meeting and its
  pass to the opener (`onEdit`, GroupChat), which reopens the schedule dialog
  in edit mode — the card itself never publishes. Deleting revokes the
  meeting's passes first (meeting-actions.js) and is open to the author and
  channel moderators.
-->
<script>
  import { TimelineModel } from 'applesauce-core/models';
  import * as m from '$lib/paraglide/messages';
  import { modalStore } from '$lib/stores/modal.svelte.js';
  import { eventStore, pool } from '$lib/stores/nostr-infrastructure.svelte';
  import { useProfileMap } from '$lib/stores/profile-map.svelte.js';
  import ProfileAvatar from '$lib/components/shared/ProfileAvatar.svelte';
  import { CalendarIcon } from '$lib/components/icons';
  import { showToast } from '$lib/helpers/toast';
  import { formatTimestamp, formatTimeOfDay, formatTimeZoneName } from '$lib/helpers/dates.js';
  import { hasNip44 } from '$lib/helpers/nip44.js';
  import { unique } from '$lib/helpers/unique.js';
  import { getUserDisplayName } from '$lib/helpers/message-utils.js';
  import {
    meetingTimes,
    meetingPhase,
    meetingCoordinate,
    meetingLink,
    meetingTitle,
    canJoinMeetingNow,
    GUEST_EARLY_S,
    nextMeetingBoundary,
    findMeetingPass,
    buildMeetingIcs,
    icsFileName
  } from '$lib/groups/meetings.js';
  import { CALL_PASS_KIND, passLinkFor } from '$lib/groups/call-passes.js';
  import { buildChannelLink } from '$lib/helpers/message-anchor.js';
  import { deleteMeeting } from '$lib/groups/meeting-actions.js';
  import { isPubliclyListed, publicCopyDTag } from '$lib/groups/public-meeting.js';
  import { findPublicCopy } from '$lib/groups/public-meeting-lookup.js';
  import { deleteEvent } from '$lib/helpers/eventDeletion.js';

  /**
   * @typedef {object} Props
   * @property {any} event - the meeting (kind 31923)
   * @property {{id: string, relay: string}} pointer - the channel
   * @property {{pubkey: string, signer: any} | null | undefined} user - active account
   * @property {boolean} isAdmin - channel moderator (may delete any meeting)
   * @property {(() => void) | undefined} [onJoin] - the channel's call join; absent = cannot join
   * @property {((event: any, guestPass: any | null) => void) | undefined} [onEdit] - opens the
   *   edit dialog for the author's own meeting; absent = no editing here
   * @property {boolean} [callRunning] - the channel's call has participants right now
   * @property {boolean} [focused] - opened from this meeting's link (`?meeting=`):
   *   highlighted, with what the reader needs to join up front
   */
  /** @type {Props} */
  let {
    event,
    pointer,
    user,
    isAdmin,
    onJoin = undefined,
    onEdit = undefined,
    callRunning = false,
    focused = false
  } = $props();

  // Unique per card: several cards can sit in one timeline.
  const uid = $props.id();
  const TICK_MS = 30_000;
  let nowS = $state(Math.floor(Date.now() / 1000));
  $effect(() => {
    const timer = setInterval(() => {
      nowS = Math.floor(Date.now() / 1000);
    }, TICK_MS);
    return () => clearInterval(timer);
  });
  // The 30 s clock plus an exact timer at the next phase boundary (QA round 3
  // K3): re-armed whenever `nowS` moves. Capped at setTimeout's 32-bit limit.
  $effect(() => {
    const boundary = nextMeetingBoundary([event], nowS);
    if (boundary === null) return;
    const delayMs = Math.min((boundary - nowS) * 1000 + 50, 2 ** 31 - 1);
    const timer = setTimeout(() => {
      nowS = Math.floor(Date.now() / 1000);
    }, delayMs);
    return () => clearTimeout(timer);
  });

  /** @param {string} name */
  const tagValue = (name) =>
    event.tags?.find((/** @type {string[]} */ t) => t[0] === name)?.[1] ?? '';

  const title = $derived(meetingTitle(event) || m.meeting_card_label());
  const summary = $derived((event.content || tagValue('summary') || '').trim());
  const times = $derived(meetingTimes(event));
  const phase = $derived(times ? meetingPhase(times, nowS) : 'past');

  /** @param {number} s */
  const dateOf = (s) => formatTimestamp(s, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const timeLabel = $derived.by(() => {
    if (!times) return '';
    const { start, end } = times;
    const when =
      dateOf(start) === dateOf(end)
        ? `${dateOf(start)} ${formatTimeOfDay(start)}–${formatTimeOfDay(end)}`
        : `${dateOf(start)} ${formatTimeOfDay(start)} – ${dateOf(end)} ${formatTimeOfDay(end)}`;
    // The viewer's zone, as on the call landing page: the time is theirs.
    return `${when} ${formatTimeZoneName(start)}`.trim();
  });

  const statusLabel = $derived(
    {
      upcoming: m.meeting_status_upcoming(),
      joinable: m.meeting_status_joinable(),
      running: m.meeting_status_running(),
      past: m.meeting_status_past()
    }[phase]
  );
  const statusClass = $derived(
    phase === 'running'
      ? 'badge-primary'
      : phase === 'joinable'
        ? 'badge-accent'
        : phase === 'past'
          ? 'badge-ghost'
          : 'badge-outline'
  );

  // Invitees: tag-derived, so deduped before the keyed lists (AGENTS.md).
  const invitedPubkeys = $derived(
    unique(
      (event.tags ?? [])
        .filter((/** @type {string[]} */ t) => t[0] === 'p' && /^[0-9a-f]{64}$/.test(t[1] ?? ''))
        .map((/** @type {string[]} */ t) => t[1])
    )
  );
  const invitedNames = $derived(
    unique(
      (event.tags ?? [])
        .filter((/** @type {string[]} */ t) => t[0] === 'participant')
        .map((/** @type {string[]} */ t) => (t[1] ?? '').trim())
        .filter(Boolean)
    )
  );
  const getProfiles = useProfileMap(() => invitedPubkeys);

  // Join: from 15 minutes before the start; after the end only while the
  // channel's call still runs (the call is the channel's, not the meeting's).
  const showJoin = $derived(!!onJoin && (phase !== 'past' || callRunning));
  const joinEnabled = $derived(canJoinMeetingNow(phase, callRunning));

  // Opened from the meeting's link: what stands between the reader and the
  // call, said once above the buttons. Joinable now → no text, the focus
  // lands on "Beitreten" (one click: the browser asks for camera and mic
  // only after a user action, so the link never starts a call by itself).
  /** @type {HTMLButtonElement | undefined} */
  let joinButton = $state();
  const focusNote = $derived.by(() => {
    if (!focused || !times || (phase === 'past' && !callRunning)) return null;
    if (!user) return 'login';
    if (!onJoin) return 'members';
    if (!joinEnabled) return 'later';
    return null;
  });
  const joinFrom = $derived.by(() => {
    if (!times) return '';
    const opens = times.start - GUEST_EARLY_S;
    const sameDay = dateOf(opens) === dateOf(nowS);
    return sameDay ? formatTimeOfDay(opens) : `${dateOf(opens)} ${formatTimeOfDay(opens)}`;
  });
  $effect(() => {
    if (focused && joinEnabled && joinButton) joinButton.focus();
  });

  const isAuthor = $derived(!!user && user.pubkey === event.pubkey);
  const canDelete = $derived(!!user && (isAuthor || isAdmin));
  // Only the author can re-sign the addressable event (a moderator cannot).
  const canEdit = $derived(isAuthor && !!onEdit);

  // The organiser's guest link: the meeting's pass, read from the store.
  // GroupChat lists the channel's passes ONCE per visit (any of the
  // organiser's devices) and a pass minted a moment ago is added there by
  // the scheduler, so no card fetches on its own; a past meeting reads
  // nothing.
  const coordinate = $derived(meetingCoordinate(event));
  const canHaveLink = $derived(isAuthor && hasNip44(user?.signer));
  const linkActive = $derived(canHaveLink && phase !== 'past');
  /** @type {any[]} */
  let passes = $state.raw([]);
  $effect(() => {
    const coord = coordinate;
    if (!linkActive) return;
    const sub = eventStore
      .model(TimelineModel, { kinds: [CALL_PASS_KIND], '#a': [coord] })
      .subscribe((events) => {
        passes = events;
      });
    return () => sub.unsubscribe();
  });
  const guestPass = $derived.by(() => {
    if (!linkActive) return null;
    const live = passes.filter((pass) => {
      const exp = Number(
        pass.tags?.find((/** @type {string[]} */ t) => t[0] === 'expiration')?.[1]
      );
      return pass.pubkey === user?.pubkey && Number.isFinite(exp) && exp > nowS;
    });
    return findMeetingPass(live, coordinate);
  });

  async function copyLink() {
    const url = meetingLink(event, buildChannelLink(window.location, pointer.id));
    try {
      await navigator.clipboard.writeText(url);
      showToast(m.meeting_card_link_copied(), 'success');
    } catch {
      showToast(m.meeting_card_link_copy_failed(), 'error');
    }
  }

  async function copyGuestLink() {
    if (!guestPass || !user) return;
    const url = await passLinkFor(guestPass, user, pointer, window.location.origin);
    if (!url) {
      showToast(m.meeting_card_guest_link_failed(), 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast(m.meeting_card_guest_link_copied(), 'success');
    } catch {
      showToast(m.meeting_card_guest_link_failed(), 'error');
    }
  }

  function downloadIcs() {
    if (!times) return;
    const ics = buildMeetingIcs({
      title,
      start: times.start,
      end: times.end,
      description: summary,
      url: tagValue('location'),
      uid: coordinate,
      // SEQUENCE/LAST-MODIFIED: an edit re-publishes the coordinate with a
      // newer created_at, so a calendar that already imported the meeting
      // replaces its entry instead of adding a second one.
      modifiedS: event.created_at
    });
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = icsFileName(title);
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  let confirmDelete = $state(false);
  let deleting = $state(false);

  async function runDelete() {
    if (!user || deleting) return;
    deleting = true;
    try {
      // Its public calendar entry goes FIRST, so a failure leaves the meeting
      // (and its marker) in place for another try instead of an entry nobody
      // can find any more. Only the author can remove it: a moderator
      // deleting someone else's meeting leaves that author's entry.
      if (isPubliclyListed(event) && event.pubkey === user.pubkey) {
        const copy = await findPublicCopy(user.pubkey, publicCopyDTag(event));
        const removed = copy ? await deleteEvent(copy, user) : { success: true };
        if (!removed.success) throw new Error(m.meeting_public_unlist_failed());
      }
      const deletion = await deleteMeeting({
        relayConn: pool.relay(pointer.relay),
        event,
        user,
        asAdmin: isAdmin,
        // Its chat announcement goes with it (schedule-meeting.js).
        announcements: eventStore.getByFilters({ kinds: [9], '#a': [coordinate] })
      });
      // Kind 5 (author): the store's delete handling drops the meeting from
      // every TimelineModel. Kind 9005 (moderator): GroupChat's deletions
      // model hides it, as for any moderated message.
      eventStore.add(deletion);
      confirmDelete = false;
      showToast(m.meeting_card_deleted(), 'success');
    } catch (err) {
      console.error('meeting: delete failed', err);
      // The relay's own words ("can't delete very old group message", a
      // moderation refusal) tell the organiser what to do next.
      const reason = (err instanceof Error ? err.message : String(err ?? '')).trim();
      showToast(
        reason ? m.meeting_card_delete_failed_reason({ reason }) : m.meeting_card_delete_failed(),
        'error'
      );
    }
    deleting = false;
  }
</script>

<!-- Attachment-card grammar (cf. PollMessage): paper surface with ink text
     so the card reads the same on a primary "own message" bubble. -->
<div
  data-testid="meeting-card"
  class="mt-2 w-full min-w-64 rounded-lg border bg-base-100 p-3 text-base-content {focused
    ? 'border-primary ring-2 ring-primary/40'
    : 'border-base-300'}"
>
  <div class="flex items-start justify-between gap-2">
    <div class="min-w-0">
      <p class="flex cursor-default items-center gap-1 text-xs text-base-content/60 select-none">
        <CalendarIcon class_="w-3.5 h-3.5" />
        {m.meeting_card_label()}
      </p>
      <p class="font-semibold break-words" data-testid="meeting-card-title">{title}</p>
      <p class="text-sm" data-testid="meeting-card-time">{timeLabel}</p>
    </div>
    <span
      class="badge shrink-0 cursor-default badge-sm select-none {statusClass}"
      data-testid="meeting-card-status">{statusLabel}</span
    >
    {#if isPubliclyListed(event)}
      <!-- also an ordinary public calendar event (public-meeting.js): say so,
           the channel may be closed later while that entry stays -->
      <span
        class="badge shrink-0 cursor-default badge-ghost badge-sm select-none"
        data-testid="meeting-card-public">{m.meeting_card_public_label()}</span
      >
    {/if}
  </div>

  {#if summary}
    <p class="mt-2 text-sm break-words whitespace-pre-line">{summary}</p>
  {/if}

  {#if invitedPubkeys.length || invitedNames.length}
    <div class="mt-2 flex flex-wrap items-center gap-1 text-xs text-base-content/70">
      <span class="mr-1 cursor-default select-none">{m.meeting_card_participants()}</span>
      {#each invitedPubkeys as pubkey (pubkey)}
        <span title={getUserDisplayName(pubkey, getProfiles().get(pubkey))}>
          <ProfileAvatar {pubkey} profile={getProfiles().get(pubkey)} size="xs" />
        </span>
      {/each}
      {#each invitedNames as name (name)}
        <span class="badge cursor-default badge-ghost badge-sm select-none">{name}</span>
      {/each}
    </div>
  {/if}

  {#if focusNote}
    <div
      class="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-base-200 px-3 py-2 text-sm"
      data-testid="meeting-card-focus"
    >
      {#if focusNote === 'login'}
        <span>{m.meeting_card_focus_login()}</span>
        <button
          type="button"
          class="btn btn-sm btn-primary"
          data-testid="meeting-card-focus-login"
          onclick={() => modalStore.openModal('login')}
        >
          {m.meeting_card_focus_login_button()}
        </button>
      {:else if focusNote === 'members'}
        <span>{m.meeting_card_focus_members_only()}</span>
      {:else}
        <span>{m.meeting_card_focus_join_from({ when: joinFrom })}</span>
      {/if}
    </div>
  {/if}

  <div class="mt-3 flex flex-wrap gap-2">
    {#if showJoin}
      <button
        type="button"
        class="btn btn-sm btn-primary"
        data-testid="meeting-card-join"
        bind:this={joinButton}
        disabled={!joinEnabled}
        title={joinEnabled ? m.meeting_card_join() : m.meeting_card_join_hint()}
        onclick={() => onJoin?.()}
      >
        {m.meeting_card_join()}
      </button>
    {/if}
    <button
      type="button"
      class="btn btn-ghost btn-sm"
      data-testid="meeting-card-ics"
      onclick={downloadIcs}
    >
      {m.meeting_card_ics()}
    </button>
    <button
      type="button"
      class="btn btn-ghost btn-sm"
      data-testid="meeting-card-copy-link"
      onclick={copyLink}
    >
      {m.meeting_card_copy_link()}
    </button>
    {#if guestPass}
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        data-testid="meeting-card-guest-link"
        onclick={copyGuestLink}
      >
        {m.meeting_card_copy_guest_link()}
      </button>
    {/if}
    {#if canEdit}
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        data-testid="meeting-card-edit"
        onclick={() => onEdit?.(event, guestPass)}
      >
        {m.meeting_card_edit()}
      </button>
    {/if}
    {#if canDelete}
      <button
        type="button"
        class="btn text-error btn-ghost btn-sm"
        data-testid="meeting-card-delete"
        onclick={() => (confirmDelete = true)}
      >
        {m.meeting_card_delete()}
      </button>
    {/if}
  </div>
</div>

{#if confirmDelete}
  <div
    class="modal-open modal"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="{uid}-delete-title"
    data-testid="meeting-card-delete-dialog"
  >
    <div class="modal-box max-w-sm text-base-content">
      <h3 id="{uid}-delete-title" class="font-bold">{m.meeting_card_delete_confirm_title()}</h3>
      <p class="py-2 text-sm opacity-70">{m.meeting_card_delete_confirm_body()}</p>
      <p class="truncate rounded bg-base-200 px-2 py-1 text-xs">{title} · {timeLabel}</p>
      <div class="modal-action">
        <button class="btn btn-ghost" onclick={() => (confirmDelete = false)}
          >{m.common_cancel()}</button
        >
        <button
          class="btn btn-error"
          data-testid="meeting-card-delete-confirm"
          disabled={deleting}
          onclick={runDelete}
        >
          {m.meeting_card_delete()}
        </button>
      </div>
    </div>
  </div>
{/if}
