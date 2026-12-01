<script>
  import {
    useMarkJoinedRead,
    chatReadAt,
    isChatMuted,
    setChatMuted
  } from '$lib/groups/joined-unread.svelte.js';
  import { BellIcon, BellSlashIcon } from '$lib/components/icons';
  import { getContext, untrack } from 'svelte';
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
    groupMessagesByDate,
    firstUnreadId
  } from '$lib/helpers/message-utils.js';
  import { TimelineModel } from 'applesauce-core/models';
  import ReactionBar from '$lib/components/reactions/ReactionBar.svelte';
  import { customEmojisIn } from '$lib/helpers/emoji-autocomplete.js';
  import * as m from '$lib/paraglide/messages';
  import { modalStore } from '$lib/stores/modal.svelte.js';
  import ChatMessageList from '$lib/components/chat/ChatMessageList.svelte';
  import ChatMessageRow from '$lib/components/chat/ChatMessageRow.svelte';
  import ChatComposer from '$lib/components/chat/ChatComposer.svelte';
  import ChatJumpButton from '$lib/components/chat/ChatJumpButton.svelte';
  import { isNearBottom } from '$lib/helpers/scroll-memory.js';
  import { publishEventOptimistic } from '$lib/services/publish-service.js';
  import { showToast } from '$lib/helpers/toast';
  import { getAppRelaysForCategory } from '$lib/services/app-relay-service.svelte.js';
  import { mentionPubkeysIn, pTagPubkeys } from '$lib/helpers/mention-autocomplete.js';
  import { useChatAttachments, appendUrlToDraft } from '$lib/stores/chat-attachments.svelte.js';
  import { collectImetaTags } from '$lib/helpers/imeta.js';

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

  // Custom emoji state
  const getUserEmojiSets = useUserEmojiSets();
  let customEmojiSets = $derived(getUserEmojiSets());

  // Reply state
  /** @type {any} */
  let replyingTo = $state(null);

  /** @type {ReturnType<typeof ChatComposer> | undefined} */
  let messageInput = $state(undefined);

  // Files picked, pasted or dropped into the composer: uploaded to the
  // user's Blossom server, URL into the draft, imeta tag along at send time
  // (same contract as the NIP-29 channel chat).
  const attachments = useChatAttachments(getActiveUser);
  /** @param {File[]} files */
  function attachFiles(files) {
    if (isSending) return;
    return attachments.attach(files, (url) => {
      newMessage = appendUrlToDraft(newMessage, url);
    });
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
  // The "new messages" line stays where the read marker stood when this
  // conversation was opened: read once per conversation, never tracked.
  const readAtOpen = $derived.by(() => {
    const pubkey = derivedCommunityPubkey;
    return untrack(() => chatReadAt(pubkey));
  });
  const unreadFromId = $derived(
    firstUnreadId(displayedMessages, readAtOpen, getActiveUser()?.pubkey)
  );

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

  async function sendMessage() {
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

  // Auto-scroll to bottom when new messages arrive (only if already near bottom)
  /** @type {HTMLElement} */
  let chatContainer;
  let prevMessageCount = 0;
  $effect(() => {
    if (chatContainer && displayedMessages.length > 0) {
      const isNewMessage = displayedMessages.length > prevMessageCount;
      if (prevMessageCount === 0 || (isNewMessage && isNearBottom(chatContainer))) {
        chatContainer.scrollTop = chatContainer.scrollHeight;
      }
      prevMessageCount = displayedMessages.length;
    }
  });

  let atBottom = $state(true);
  function jumpToBottom() {
    if (chatContainer) chatContainer.scrollTop = chatContainer.scrollHeight;
    atBottom = true;
  }

  // Auto-load older messages on scroll to top
  function handleScroll() {
    if (chatContainer) atBottom = isNearBottom(chatContainer);
    if (chatContainer && chatContainer.scrollTop < 50 && hasMore && !isLoadingMore) {
      loadMore();
    }
  }
</script>

<div class="relative flex h-full min-h-0 flex-col">
  {#if getActiveUser() && derivedCommunityPubkey}
    {@const muted = isChatMuted(derivedCommunityPubkey)}
    <!-- No dot and no sound for this chat on this device. -->
    <button
      type="button"
      data-testid="chat-mute-toggle"
      class="btn absolute top-2 right-4 z-10 btn-circle bg-base-100 btn-ghost btn-xs"
      aria-pressed={muted}
      title={muted ? m.chat_unmute() : m.chat_mute()}
      aria-label={muted ? m.chat_unmute() : m.chat_mute()}
      onclick={() => setChatMuted(derivedCommunityPubkey, !muted)}
    >
      {#if muted}<BellSlashIcon class_="h-4 w-4" />{:else}<BellIcon class_="h-4 w-4" />{/if}
    </button>
  {/if}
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
      <ChatMessageList items={groupedMessages} {unreadFromId}>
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
      {#if !atBottom}<ChatJumpButton onclick={jumpToBottom} />{/if}
    {/if}
  </div>

  <!-- Floating pill input -->
  {#if getActiveUser() && canPublish}
    <!-- paper: the chat sits on the page's beige, a beige pill was invisible
      on an empty chat (journey-test finding). -->
    <ChatComposer
      bind:this={messageInput}
      bind:value={newMessage}
      {customEmojiSets}
      placeholder={m.community_views_chat_input_placeholder()}
      sending={isSending}
      onSubmit={sendMessage}
      replyTo={replyingTo && {
        content: replyingTo.content,
        name: getUserDisplayName(replyingTo.pubkey)
      }}
      onCancelReply={() => (replyingTo = null)}
      onAttachFiles={attachFiles}
      uploading={attachments.uploading}
      paper
      testid="chat-input"
    />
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
