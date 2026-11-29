<script>
  import { useMarkJoinedRead } from '$lib/groups/joined-unread.svelte.js';
  import { getContext } from 'svelte';
  import { eventStore, pool } from '$lib/stores/nostr-infrastructure.svelte';
  import { useActiveUser } from '$lib/stores/accounts.svelte';
  import { runtimeConfig } from '$lib/stores/config.svelte.js';
  import { useProfileMap } from '$lib/stores/profile-map.svelte.js';
  import { useUserEmojiSets } from '$lib/stores/user-emoji-sets.svelte.js';
  import { storeEvents } from 'applesauce-relay/operators';
  import {
    formatMessageTimestamp,
    getUserDisplayName as getDisplayName,
    getReplyParentId,
    groupMessagesByDate
  } from '$lib/helpers/message-utils.js';
  import { TimelineModel } from 'applesauce-core/models';
  import ReactionBar from '$lib/components/reactions/ReactionBar.svelte';
  import EmojiPicker from '$lib/components/shared/EmojiPicker.svelte';
  import ComposerInput from '$lib/components/shared/ComposerInput.svelte';
  import { customEmojisIn } from '$lib/helpers/emoji-autocomplete.js';
  import { SmilePlusIcon, SendIcon, ReplyIcon } from '$lib/components/icons';
  import * as m from '$lib/paraglide/messages';
  import { modalStore } from '$lib/stores/modal.svelte.js';
  import ChatMessageList from '$lib/components/chat/ChatMessageList.svelte';
  import ChatMessageRow from '$lib/components/chat/ChatMessageRow.svelte';
  import { publishEventOptimistic } from '$lib/services/publish-service.js';
  import { showToast } from '$lib/helpers/toast';
  import { getAppRelaysForCategory } from '$lib/services/app-relay-service.svelte.js';
  import { mentionPubkeysIn, pTagPubkeys } from '$lib/helpers/mention-autocomplete.js';
  import { useChatAttachments, appendUrlToDraft } from '$lib/stores/chat-attachments.svelte.js';
  import { collectImetaTags } from '$lib/helpers/imeta.js';
  import { fileDropZone } from '$lib/helpers/file-drop.js';

  const getAllowedAuthors = getContext('allowedAuthors');

  /** @type {any} */
  let {
    communikeyEvent,
    _communityProfile = null,
    communityPubkey = '',
    canPublish = true
  } = $props();

  const PAGE_SIZE = 20;

  // Reactive state
  let messages = $state.raw(/** @type {any[]} */ ([]));
  const getActiveUser = useActiveUser();
  const getUserProfiles = useProfileMap(() =>
    messages.filter((m) => m && m.pubkey).map((m) => m.pubkey)
  );
  let userProfiles = $derived(getUserProfiles());
  let newMessage = $state('');
  let isLoading = $state(true);
  let isLoadingMore = $state(false);
  let hasMore = $state(true);
  let isSending = $state(false);
  let showEmojiPicker = $state(false);

  // Custom emoji state
  const getUserEmojiSets = useUserEmojiSets();
  let customEmojiSets = $derived(getUserEmojiSets());

  // Reply state
  /** @type {any} */
  let replyingTo = $state(null);

  /** @type {ReturnType<typeof ComposerInput> | undefined} */
  let messageInput = $state(undefined);

  // Files picked, pasted or dropped into the composer: uploaded to the
  // user's Blossom server, URL into the draft, imeta tag along at send time
  // (same contract as the NIP-29 channel chat).
  const attachments = useChatAttachments(getActiveUser);
  /** @type {HTMLInputElement | null} */
  let fileInput = $state(null);
  /** @param {File[]} files */
  function attachFiles(files) {
    if (isSending) return;
    return attachments.attach(files, (url) => {
      newMessage = appendUrlToDraft(newMessage, url);
    });
  }
  /** @param {Event} e */
  function handleFileChange(e) {
    const input = /** @type {HTMLInputElement} */ (e.currentTarget);
    const files = Array.from(input.files ?? []);
    // Reset so picking the same file again re-fires change.
    input.value = '';
    if (files.length) attachFiles(files);
  }

  let displayedMessages = $derived.by(() => {
    const allowed = getAllowedAuthors?.();
    const valid = messages.filter((m) => m && m.id && m.pubkey && m.content);
    const filtered = allowed ? valid.filter((m) => allowed.includes(m.pubkey)) : valid;
    // TimelineModel returns newest-first; chat needs oldest-first
    return filtered.toReversed();
  });

  // Group messages by date for separators
  let groupedMessages = $derived(groupMessagesByDate(displayedMessages));

  // Derive community pubkey from communikey event if not provided as prop
  let derivedCommunityPubkey = $derived(communityPubkey || communikeyEvent?.pubkey || '');

  // The chat on screen is read: its dot on the tab and the rail icon clears.
  useMarkJoinedRead(() => ({ chat: derivedCommunityPubkey }));

  // Track chat relays and base filter for reuse in loadMore
  let chatRelays = $derived([
    ...getAppRelaysForCategory('communikey'),
    ...(runtimeConfig.fallbackRelays || [])
  ]);

  // Subscribe to chat messages using storeEvents + TimelineModel pattern.
  // isLoading clears on whichever happens first: model emits events, EOSE
  // arrives, error, or a fallback timeout. The fallback is required because
  // pool.group(...).subscription(...) does not reliably deliver EOSE on a
  // tab-switch resubscribe (cold reload works because connection state is
  // fresh). The pool's eoseTimeout is 3s; we add a small grace period.
  $effect(() => {
    if (!derivedCommunityPubkey) return;

    isLoading = true;
    hasMore = true;
    const filter = { kinds: [9], '#h': [derivedCommunityPubkey] };

    const fallbackTimer = setTimeout(() => {
      isLoading = false;
    }, 4000);

    // v6: subscription() emits only events (no 'EOSE' marker); the spinner is
    // dropped by the fallback timer above or by the first rendered events below.
    const subSub = pool
      .group(chatRelays)
      .subscription({ ...filter, limit: PAGE_SIZE })
      .pipe(storeEvents(eventStore))
      .subscribe({
        error: () => {
          isLoading = false;
        }
      });

    const modelSub = eventStore.model(TimelineModel, filter).subscribe((events) => {
      messages = events;
      // First batch of events means we have something to render — drop the
      // spinner immediately so users see content even if EOSE never arrives.
      if (events.length > 0) isLoading = false;
    });

    return () => {
      clearTimeout(fallbackTimer);
      subSub.unsubscribe();
      modelSub.unsubscribe();
    };
  });

  /** Load older messages before the oldest currently displayed */
  function loadMore() {
    if (isLoadingMore || !derivedCommunityPubkey || messages.length === 0) return;

    isLoadingMore = true;
    const oldestTimestamp = messages[messages.length - 1].created_at;

    const olderFilter = {
      kinds: [9],
      '#h': [derivedCommunityPubkey],
      until: oldestTimestamp - 1,
      limit: PAGE_SIZE
    };

    // v6: request() completes after EOSE (or timeout) and emits only events,
    // replacing the manual EOSE-and-unsubscribe bookkeeping.
    let count = 0;
    pool
      .group(chatRelays)
      .request(olderFilter, { timeout: 10_000 })
      .pipe(storeEvents(eventStore))
      .subscribe({
        next: () => {
          count++;
        },
        error: () => {
          isLoadingMore = false;
        },
        complete: () => {
          if (count < PAGE_SIZE) hasMore = false;
          isLoadingMore = false;
        }
      });
  }

  /**
   * @param {Event} [event]
   */
  async function sendMessage(event) {
    event?.preventDefault();

    const activeUser = getActiveUser();
    if (!activeUser || !newMessage.trim() || !derivedCommunityPubkey) return;

    const messageContent = newMessage.trim();
    newMessage = '';
    isSending = true;

    try {
      // NIP-27 mentions (npub + nprofile) become NIP-10 p tags
      const mentionTags = mentionPubkeysIn(messageContent).map((pk) => ['p', pk]);
      const chatEvent = {
        kind: 9,
        content: messageContent,
        tags: [['h', derivedCommunityPubkey], ...mentionTags],
        created_at: Math.floor(Date.now() / 1000),
        pubkey: activeUser.pubkey
      };

      // Add reply tags (NIP-10 markers); a mentioned reply author is tagged once
      if (replyingTo) {
        chatEvent.tags.push(['e', replyingTo.id, '', 'reply']);
        if (!chatEvent.tags.some((t) => t[0] === 'p' && t[1] === replyingTo.pubkey)) {
          chatEvent.tags.push(['p', replyingTo.pubkey]);
        }
      }

      // NIP-30: one emoji tag per custom shortcode the text still contains
      for (const emoji of customEmojisIn(messageContent, customEmojiSets)) {
        chatEvent.tags.push(['emoji', emoji.shortcode, emoji.url]);
      }
      // NIP-92: one imeta tag per uploaded file whose URL is still in the text
      chatEvent.tags.push(...collectImetaTags(messageContent, attachments.pending()));

      const signedEvent = await activeUser.signer.signEvent(chatEvent);
      isSending = false;
      attachments.markSent(messageContent);

      eventStore.add(signedEvent);

      // Mentioned users get the message on their read relays too.
      publishEventOptimistic(
        signedEvent,
        [
          derivedCommunityPubkey,
          ...pTagPubkeys(signedEvent).filter((p) => p !== derivedCommunityPubkey)
        ],
        {
          communityEvent: communikeyEvent,
          // Total publish failure removes the optimistic message from the
          // store again — the bubble appears, then silently vanishes
          // (journey-test 2026-08-17, "chat send failed" with zero feedback).
          // Surface it and give the text back for a retry.
          onStatusChange: (status) => {
            if (status.status === 'failed') {
              showToast(m.community_views_chat_send_failed(), 'error');
              if (!newMessage.trim()) newMessage = messageContent;
            }
          }
        }
      );

      replyingTo = null;
    } catch (error) {
      console.error('Failed to send message:', error);
      newMessage = messageContent;
      isSending = false;
    }
  }

  /** @param {string} pubkey */
  function getUserDisplayName(pubkey) {
    return getDisplayName(pubkey, userProfiles.get(pubkey));
  }

  /** Picker: insert a unicode emoji at the caret (ComposerInput renders it) */
  function insertEmoji(/** @type {string} */ emoji) {
    messageInput?.insert(emoji);
    showEmojiPicker = false;
  }

  /** Picker: insert a custom emoji at the caret — shown inline as its image */
  function insertCustomEmoji(/** @type {{ shortcode: string, url: string }} */ emoji) {
    messageInput?.insert(emoji);
    showEmojiPicker = false;
  }

  // Auto-scroll to bottom when new messages arrive (only if already near bottom)
  /** @type {HTMLElement} */
  let chatContainer;
  let prevMessageCount = 0;
  $effect(() => {
    if (chatContainer && displayedMessages.length > 0) {
      const isNewMessage = displayedMessages.length > prevMessageCount;
      const isNearBottom =
        chatContainer.scrollHeight - chatContainer.scrollTop - chatContainer.clientHeight < 100;
      if (prevMessageCount === 0 || (isNewMessage && isNearBottom)) {
        chatContainer.scrollTop = chatContainer.scrollHeight;
      }
      prevMessageCount = displayedMessages.length;
    }
  });

  // Auto-load older messages on scroll to top
  function handleScroll() {
    if (chatContainer && chatContainer.scrollTop < 50 && hasMore && !isLoadingMore) {
      loadMore();
    }
  }
</script>

<div class="flex h-full min-h-0 flex-col">
  <!-- Messages container -->
  <div
    bind:this={chatContainer}
    onscroll={handleScroll}
    class="flex-1 space-y-1 overflow-y-auto px-4 py-2"
  >
    {#if isLoadingMore}
      <div class="flex justify-center py-2">
        <span class="loading loading-sm loading-spinner"></span>
      </div>
    {/if}

    {#if isLoading}
      <div class="flex items-center justify-center py-8">
        <span class="loading loading-md loading-spinner"></span>
      </div>
    {:else if displayedMessages.length === 0}
      <div class="py-8 text-center text-base-content/50">
        {m.community_views_chat_empty()}
      </div>
    {:else}
      <ChatMessageList items={groupedMessages}>
        {#snippet row(/** @type {any} */ message)}
          {@const isOwnMessage = getActiveUser() && message.pubkey === getActiveUser()?.pubkey}
          {@const replyToId = getReplyParentId(message)}
          {@const replyParent = replyToId
            ? displayedMessages.find((msg) => msg.id === replyToId)
            : null}
          <ChatMessageRow
            {message}
            {isOwnMessage}
            displayName={getUserDisplayName(message.pubkey)}
            timestamp={formatMessageTimestamp(message.created_at)}
            profile={userProfiles.get(message.pubkey)}
            replyPreview={replyParent
              ? {
                  displayName: getUserDisplayName(replyParent.pubkey),
                  content: replyParent.content
                }
              : null}
            onReply={getActiveUser() && canPublish
              ? (msg) => {
                  replyingTo = msg;
                  messageInput?.focus();
                }
              : null}
            showLinkPreviews
          >
            {#snippet reactions(/** @type {any} */ msg)}
              <ReactionBar event={msg} relays={chatRelays} lazy addButtonOnHover />
            {/snippet}
          </ChatMessageRow>
        {/snippet}
      </ChatMessageList>
    {/if}
  </div>

  <!-- Floating pill input -->
  {#if getActiveUser() && canPublish}
    <div class="relative px-4 pt-2 pb-4">
      <!-- Emoji picker dropdown -->
      {#if showEmojiPicker}
        <div
          class="absolute bottom-full left-4 z-10 mb-2 flex max-h-80 w-72 flex-col rounded-lg bg-base-100 shadow-xl"
        >
          <EmojiPicker
            onSelect={insertEmoji}
            {customEmojiSets}
            onSelectCustom={insertCustomEmoji}
          />
        </div>
      {/if}

      <!-- Reply preview bar -->
      {#if replyingTo}
        <div
          class="flex items-center gap-2 rounded-t-2xl border border-b-0 border-base-300 bg-base-100 px-4 py-2 text-sm shadow-md"
        >
          <ReplyIcon class="h-4 w-4 shrink-0 text-base-content/60" />
          <span class="font-medium text-base-content/60"
            >{getUserDisplayName(replyingTo.pubkey)}</span
          >
          <span class="min-w-0 flex-1 truncate text-base-content/80">{replyingTo.content}</span>
          <button type="button" onclick={() => (replyingTo = null)} class="btn btn-ghost btn-xs">
            ✕
          </button>
        </div>
      {/if}

      <!-- base-100 + border, NOT base-200: the chat sits on the page's
        base-200 beige, so a base-200 pill was invisible on an empty chat
        (journey-test finding — "input box is not good visible"). -->
      <form
        onsubmit={sendMessage}
        class="flex items-end gap-2 {replyingTo
          ? 'rounded-t-none rounded-b-3xl'
          : 'rounded-3xl'} border border-base-300 bg-base-100 px-2 py-1 shadow-md data-[dragging=true]:border-primary data-[dragging=true]:bg-primary/10 data-[dragging=true]:ring-2 data-[dragging=true]:ring-primary"
        data-testid="chat-composer-form"
        use:fileDropZone={{ onFiles: attachFiles, enabled: !isSending && !attachments.uploading }}
      >
        <button
          type="button"
          onclick={() => (showEmojiPicker = !showEmojiPicker)}
          class="btn btn-circle btn-ghost btn-sm"
          title="Emoji"
        >
          <SmilePlusIcon class="h-5 w-5" />
        </button>

        <input
          bind:this={fileInput}
          type="file"
          multiple
          class="hidden"
          data-testid="chat-attach-input"
          onchange={handleFileChange}
        />
        <button
          type="button"
          class="btn btn-circle btn-ghost btn-sm"
          data-testid="chat-attach-button"
          title={m.chat_attach_file()}
          aria-label={m.chat_attach_file()}
          onclick={() => fileInput?.click()}
          disabled={isSending || attachments.uploading}
        >
          {#if attachments.uploading}
            <span class="loading loading-xs loading-spinner"></span>
          {:else}
            📎
          {/if}
        </button>

        <ComposerInput
          bind:this={messageInput}
          bind:value={newMessage}
          {customEmojiSets}
          multiline
          placeholder={m.community_views_chat_input_placeholder()}
          disabled={isSending}
          onfocus={() => (showEmojiPicker = false)}
          onSubmit={() => sendMessage()}
          onFiles={attachFiles}
          class="min-h-[2rem] py-1.5 leading-snug"
          testid="chat-input"
        />

        <button
          type="submit"
          class="btn btn-circle btn-sm btn-primary"
          disabled={!newMessage.trim() || isSending}
        >
          {#if isSending}
            <span class="loading loading-sm loading-spinner"></span>
          {:else}
            <SendIcon class="h-4 w-4" />
          {/if}
        </button>
      </form>
    </div>
  {:else}
    <div class="px-4 pt-2 pb-4">
      <div class="text-center text-base-content/70">
        <!-- A signed-in non-member must not be told to sign in (journey-test
          bug #10) — the gate is membership, not authentication. -->
        {#if getActiveUser()}
          <p>{m.community_views_chat_members_only()}</p>
        {:else}
          <div
            class="flex flex-wrap items-center justify-center gap-3 rounded-box border border-base-300 bg-base-200 p-3 font-medium text-base-content"
            data-testid="chat-login-prompt"
          >
            <span>{m.community_views_chat_login_prompt()}</span>
            <button
              type="button"
              class="btn btn-sm btn-primary"
              onclick={() => modalStore.openModal('login')}
            >
              {m.common_login()}
            </button>
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>

<!-- Close emoji picker when clicking outside -->
{#if showEmojiPicker}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 z-[9]"
    onclick={() => (showEmojiPicker = false)}
    onkeydown={(e) => {
      if (e.key === 'Escape') showEmojiPicker = false;
    }}
  ></div>
{/if}
