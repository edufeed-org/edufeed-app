<!--
  ChatMessageRow — a single chat message (DaisyUI `.chat` bubble).

  Extracted from the public community chat (Chat.svelte) so the same
  avatar/header/bubble/reply-preview/footer markup can be reused by
  ChannelChat.svelte (concord private channels), which previously hand-rolled
  a visually inferior version of the same row. Data fetching, publish paths,
  and reaction machinery stay with each caller — this component is purely
  presentational; callers resolve `displayName`/`profile`/`replyPreview`
  themselves and hand reaction rendering through the `reactions` snippet.
-->
<script>
  import { resolve } from '$app/paths';
  import NostrContentRenderer from '$lib/components/shared/NostrContentRenderer.svelte';
  import LinkPreviewList from '$lib/components/shared/LinkPreviewList.svelte';
  import ProfileAvatar from '$lib/components/shared/ProfileAvatar.svelte';
  import { CheckIcon, LinkIcon, PinIcon, ReplyIcon, TrashIcon } from '$lib/components/icons';
  import { profileLink } from '$lib/helpers/nostrUtils.js';

  /**
   * @typedef {Object} Props
   * @property {any} message - Nostr event/rumor: {id, pubkey, content, created_at, tags}
   * @property {boolean} isOwnMessage
   * @property {string} displayName - resolved display name for message.pubkey
   * @property {string} timestamp - pre-formatted timestamp string (formatMessageTimestamp)
   * @property {any} [profile] - profile object for the avatar (already resolved by caller)
   * @property {boolean} [linkProfile] - link avatar + name to the profile page (default true)
   * @property {{ displayName: string, content: string } | null} [replyPreview] - resolved reply-parent preview, or null
   * @property {((message: any) => void) | null} [onReply] - shows a hover-reveal reply button in the header when provided
   * @property {string} [replyTitle] - title attribute for the reply button (default "Reply", override for i18n)
   * @property {((message: any) => void) | null} [onDelete] - shows a hover-reveal delete button in the header when provided (caller owns permission checks and confirmation)
   * @property {string} [deleteTitle] - title attribute for the delete button (default "Delete", override for i18n)
   * @property {((message: any) => void) | null} [onCopyLink] - shows a hover-reveal copy-link button in the header when provided (message deep links)
   * @property {string} [copyLinkTitle] - title attribute for the copy-link button (default "Copy link", override for i18n)
   * @property {((message: any) => void) | null} [onPin] - shows a hover-reveal pin/unpin button in the header when provided (caller owns permission checks; `pinned` says which way it toggles)
   * @property {string} [pinTitle] - title attribute for the pin button, or for the passive marker when `pinned` without `onPin` (override for i18n)
   * @property {boolean} [pinned] - the message is on the channel's pin list: the pin button stays visible and pressed; without `onPin` a passive marker shows instead
   * @property {((message: any) => void) | null} [onSelect] - toggles this message in the caller's multi-selection: a hover-reveal select button, and while `selecting` the whole row
   * @property {string} [selectTitle] - title attribute for the select button / checkbox (override for i18n)
   * @property {boolean} [selecting] - a selection is in progress: a checkbox replaces the hover actions and a click anywhere on the row toggles it
   * @property {boolean} [selected] - this message is part of the selection
   * @property {boolean} [stacked] - continues the row above (same sender, shortly after): no avatar, no name, pulled close; time and actions sit beside the bubble and show on hover
   * @property {boolean} [showLinkPreviews] - render LinkPreviewList below the message content (default false)
   * @property {boolean} [showContent] - render the message content in the bubble (default true; false when an attachment card shows it itself, e.g. a meeting's description)
   * @property {number} [replyCount] - shows an "N replies" affordance in the footer when > 0 and `onOpenThread` is set
   * @property {string} [replyCountLabel] - pre-formatted label for that affordance (caller owns pluralisation/i18n)
   * @property {((message: any) => void) | null} [onOpenThread] - opens the thread for this message
   * @property {import('svelte').Snippet<[any]>} [reactions] - rendered inside chat-footer, receives `message`
   * @property {boolean} [reactionsEmpty] - the reactions snippet shows nothing but its hover add button: it joins the hover actions and no footer line is kept free for it
   * @property {import('svelte').Snippet<[any]>} [attachments] - rendered inside the bubble below the content, receives `message` (e.g. concord imeta media)
   * @property {import('svelte').Snippet<[string]>} [nameBadge] - rendered right after the author name (e.g. an agent badge), receives message.pubkey
   */

  /** @type {Props} */
  let {
    message,
    isOwnMessage,
    displayName,
    timestamp,
    profile = undefined,
    linkProfile = true,
    replyPreview = null,
    onReply = null,
    replyTitle = 'Reply',
    onDelete = null,
    deleteTitle = 'Delete',
    onCopyLink = null,
    copyLinkTitle = 'Copy link',
    onPin = null,
    pinTitle = 'Pin',
    pinned = false,
    onSelect = null,
    selectTitle = 'Select',
    selecting = false,
    selected = false,
    stacked = false,
    showLinkPreviews = false,
    showContent = true,
    replyCount = 0,
    replyCountLabel = '',
    onOpenThread = null,
    reactions = undefined,
    reactionsEmpty = false,
    attachments = undefined,
    nameBadge = undefined
  } = $props();

  // The footer exists for reactions today; the thread affordance shares it so a
  // message with replies but no reactions still gets one.
  const showThreadLink = $derived(replyCount > 0 && !!onOpenThread);
  const selectMode = $derived(selecting && !!onSelect);

  // Capture phase: while selecting, nothing inside the row (links, reactions,
  // the checkbox itself) acts on a click — it only toggles the selection.
  // Keyboard users toggle through the checkbox, whose Space arrives here too.
  /** @param {MouseEvent} e */
  function toggleSelected(e) {
    e.preventDefault();
    e.stopPropagation();
    onSelect?.(message);
  }
</script>

<!-- data-message-id: DOM anchor for message deep links (?message= — see
     helpers/message-anchor.js), on every row of both chat engines. -->
<!-- -mt-2: a stacked row takes back most of the list's gap-3 -->
<div
  class="group chat {isOwnMessage ? 'chat-end' : 'chat-start'} {stacked
    ? '-mt-2 pt-0'
    : ''} {selectMode ? 'relative cursor-pointer rounded-lg pl-10' : ''} {selectMode && selected
    ? 'bg-primary/10'
    : ''}"
  data-message-id={message.id}
  onclickcapture={selectMode ? toggleSelected : undefined}
>
  <!-- one fixed column at the row's left edge, whatever the bubble's width
       or side; absolute, so the .chat grid lays out as before -->
  {#if selectMode}
    <input
      type="checkbox"
      class="checkbox absolute top-1/2 left-3 -translate-y-1/2 checkbox-sm checkbox-primary"
      data-testid="chat-message-selected"
      checked={selected}
      aria-label={selectTitle}
    />
  {/if}
  {#if !isOwnMessage && stacked}
    <div class="chat-image w-8" aria-hidden="true"></div>
  {:else if !isOwnMessage}
    <ProfileAvatar
      pubkey={message.pubkey}
      {profile}
      size="sm"
      linkToProfile={linkProfile}
      class="chat-image"
    />
  {/if}

  {#snippet headerActions()}
    {#if !selectMode}
      {@render hoverActions()}
    {/if}
  {/snippet}

  {#snippet hoverActions()}
    {#if onSelect}
      <button
        type="button"
        data-testid="chat-message-select"
        onclick={() => onSelect(message)}
        class="mx-0.5 opacity-0 transition-opacity group-hover:opacity-70 hover:!opacity-100"
        title={selectTitle}
      >
        <CheckIcon class_="h-3.5 w-3.5" />
      </button>
    {/if}
    {#if onReply}
      <button
        type="button"
        onclick={() => onReply(message)}
        class="mx-0.5 opacity-0 transition-opacity group-hover:opacity-70 hover:!opacity-100"
        title={replyTitle}
      >
        <ReplyIcon class="h-3.5 w-3.5" />
      </button>
    {/if}
    {#if onDelete}
      <button
        type="button"
        data-testid="chat-message-delete"
        onclick={() => onDelete(message)}
        class="mx-0.5 text-error opacity-0 transition-opacity group-hover:opacity-70 hover:!opacity-100"
        title={deleteTitle}
      >
        <TrashIcon class="h-3.5 w-3.5" />
      </button>
    {/if}
    {#if onPin}
      <button
        type="button"
        data-testid="chat-message-pin"
        aria-pressed={pinned}
        onclick={() => onPin(message)}
        class="mx-0.5 transition-opacity hover:!opacity-100 {pinned
          ? 'text-primary opacity-70'
          : 'opacity-0 group-hover:opacity-70'}"
        title={pinTitle}
      >
        <PinIcon class_="h-3.5 w-3.5" title="" />
      </button>
    {:else if pinned}
      <span
        data-testid="chat-message-pinned"
        class="mx-0.5 inline-flex text-primary"
        title={pinTitle}
        aria-label={pinTitle}
      >
        <PinIcon class_="h-3.5 w-3.5" title="" />
      </span>
    {/if}
    {#if onCopyLink}
      <button
        type="button"
        onclick={() => onCopyLink(message)}
        class="mx-0.5 opacity-0 transition-opacity group-hover:opacity-70 hover:!opacity-100"
        title={copyLinkTitle}
        data-testid="message-copy-link"
      >
        <LinkIcon class_="h-3.5 w-3.5" />
      </button>
    {/if}
    {#if reactions && reactionsEmpty}
      {@render reactions(message)}
    {/if}
  {/snippet}

  <!-- The hover-reveal actions are hidden with opacity, so they always reserve
       their width. They sit on the INNER side of the timestamp (left of it on
       own, right-aligned messages) so the time hugs the bubble edge while idle
       and nothing shifts on hover. -->
  {#if !stacked}
    <div class="chat-header mb-1 flex items-center gap-1 text-xs opacity-70">
      {#if isOwnMessage}
        {@render headerActions()}
      {:else}
        {#if linkProfile}
          <a href={resolve(profileLink(message.pubkey))} class="font-semibold hover:underline"
            >{displayName}</a
          >
        {:else}
          <span class="font-semibold">{displayName}</span>
        {/if}
        {#if nameBadge}{@render nameBadge(message.pubkey)}{/if}
        <span>&middot;</span>
      {/if}
      <time datetime={new Date(message.created_at * 1000).toISOString()}>
        {timestamp}
      </time>
      {#if !isOwnMessage}
        {@render headerActions()}
      {/if}
    </div>
  {/if}

  <!-- stacked: 7rem stay free beside the bubble for the hover strip -->
  <div
    class="chat-bubble {isOwnMessage ? 'chat-bubble-primary' : ''} {stacked
      ? 'relative max-w-[calc(100%-7rem)]'
      : ''}"
  >
    {#if stacked}
      <div
        class="absolute top-1/2 flex -translate-y-1/2 items-center gap-1 text-xs whitespace-nowrap text-base-content/70 {isOwnMessage
          ? 'right-full mr-2 flex-row-reverse'
          : 'left-full ml-2'}"
      >
        <time
          class="opacity-0 transition-opacity group-hover:opacity-100"
          datetime={new Date(message.created_at * 1000).toISOString()}
        >
          {timestamp}
        </time>
        {@render headerActions()}
      </div>
    {/if}
    <!-- Reply quote preview -->
    {#if replyPreview}
      <div
        class="mb-1 rounded border-l-2 border-primary/40 bg-base-300/50 px-2 py-1 text-xs text-base-content/70"
      >
        <span class="font-semibold">{replyPreview.displayName}</span>
        <p class="truncate">{replyPreview.content}</p>
      </div>
    {/if}
    <!-- Chat is the only surface that opts into restricted markdown; the
         other seven NostrContentRenderer callers keep the plain walk. -->
    {#if showContent}
      <NostrContentRenderer event={message} markdown />
    {/if}
    {#if attachments}
      {@render attachments(message)}
    {/if}
    {#if showLinkPreviews}
      <LinkPreviewList event={message} />
    {/if}
  </div>

  {#if (reactions && !reactionsEmpty) || showThreadLink}
    <div class="chat-footer mt-0.5 flex items-center gap-2">
      {#if reactions && !reactionsEmpty}
        {@render reactions(message)}
      {/if}
      {#if showThreadLink}
        <button
          type="button"
          class="link text-xs link-primary"
          data-testid="thread-open"
          onclick={() => onOpenThread?.(message)}
        >
          {replyCountLabel}
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* Flash for a deep-linked message (added/removed by scrollToChatMessage in
     helpers/message-anchor.js — same visual language as comment-highlight). */
  :global(.chat-message-highlight .chat-bubble) {
    animation: chat-highlight-fade 2s ease-out;
  }

  @keyframes chat-highlight-fade {
    0% {
      box-shadow: 0 0 0 3px color-mix(in oklch, var(--color-info) 60%, transparent);
    }
    100% {
      box-shadow: 0 0 0 3px transparent;
    }
  }
</style>
