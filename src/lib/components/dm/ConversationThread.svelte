<script>
  import { untrack } from 'svelte';
  import { resolve } from '$app/paths';
  import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
  import { useActiveUser } from '$lib/stores/accounts.svelte';
  import { useProfileMap } from '$lib/stores/profile-map.svelte.js';
  import { useUserEmojiSets } from '$lib/stores/user-emoji-sets.svelte.js';
  import { LegacyMessagesGroup } from 'applesauce-common/models';
  import { getWrappedMessageParent } from 'applesauce-common/helpers/wrapped-messages';
  import { getLegacyMessageParent } from 'applesauce-common/helpers/legacy-messages';
  import { DmThreadModel } from '$lib/models/wrapped-dm.js';
  import { isDmFileRumor, reactionDisplayContent } from '$lib/helpers/dm-rumors.js';
  import DmFileMessage from '$lib/components/dm/DmFileMessage.svelte';
  import GroupInviteCard from '$lib/components/dm/GroupInviteCard.svelte';
  import CallInviteCard from '$lib/components/dm/CallInviteCard.svelte';
  import {
    parseCallInvite,
    callFromConversation,
    rememberCallOrigin
  } from '$lib/groups/quick-call.js';
  import { probeRelayAvSupport } from '$lib/groups/livekit.js';
  import { isRelayMembershipRequired } from '$lib/groups/group-management.js';
  import { joinGroupCallWithConfirm, getGroupCallState } from '$lib/groups/group-call.svelte.js';
  import { channelKey } from '$lib/groups/community-pointer.js';
  import { getGroupsRelays } from '$lib/helpers/relay-helper.js';
  import { parseGroupInvite } from '$lib/groups/invite-link.js';
  import { getEncryptedContent } from 'applesauce-core/helpers/encrypted-content';
  import { SendLegacyMessage, ReplyToLegacyMessage } from 'applesauce-actions/actions';
  // Local NIP-17 actions: same rumor as applesauce's, plus NIP-30 `emoji`
  // tags for picked custom emojis (the stock actions have no hook for them).
  import {
    SendWrappedMessage,
    ReplyToWrappedMessage,
    SendWrappedFile
  } from '$lib/actions/dm-actions.js';
  import { actionRunnerOptimistic } from '$lib/stores/action-runner.svelte.js';
  import {
    markConversationAsRead,
    ensureLegacyMessagesUnlocked,
    fetchLegacyConversationHistory,
    getConversationReadAt
  } from '$lib/services/dm-service.svelte.js';
  import {
    isLegacyConversationId,
    normalizeLegacyMessage,
    looksLikeNip04Ciphertext
  } from '$lib/helpers/dm.js';
  import { ensureRecipientDmRelays } from '$lib/services/dm-recipient-relays.js';
  import { sendWrappedDm } from '$lib/services/wrapped-dm.js';
  import { runtimeConfig } from '$lib/stores/config.svelte.js';
  import {
    formatMessageTimestamp,
    getUserDisplayName as getDisplayName,
    groupMessagesByDate,
    firstUnreadId
  } from '$lib/helpers/message-utils.js';
  import { isNearBottom } from '$lib/helpers/scroll-memory.js';
  import { showToast } from '$lib/helpers/toast.js';
  import { getMutedPubkeys, muteUser, unmuteUser } from '$lib/stores/mute-list.svelte.js';
  import { swipeable } from '$lib/helpers/swipe.js';
  import ChatMessageList from '$lib/components/chat/ChatMessageList.svelte';
  import ChatMessageRow from '$lib/components/chat/ChatMessageRow.svelte';
  import ChatComposer from '$lib/components/chat/ChatComposer.svelte';
  import ChatJumpButton from '$lib/components/chat/ChatJumpButton.svelte';
  import ProfileAvatar from '$lib/components/shared/ProfileAvatar.svelte';
  import OfficialBadge from '$lib/components/shared/OfficialBadge.svelte';
  import { customEmojisIn } from '$lib/helpers/emoji-autocomplete.js';
  import { ChevronLeftIcon, AlertIcon, VideoIcon } from '$lib/components/icons';
  import * as m from '$lib/paraglide/messages';
  import { profileLink } from '$lib/helpers/nostrUtils.js';

  /**
   * @type {{
   *   conversationId: string,
   *   participants: string[],
   *   onBack?: () => void
   * }}
   */
  let { conversationId, participants, onBack } = $props();

  const getActiveUser = useActiveUser();

  // Legacy (NIP-04) conversations are marked insecure and use the kind-4
  // send/decrypt path (still writable, so NIP-04-only peers can be answered).
  // The `legacy:`-prefixed conversation id is the single signal the page passes
  // through, so we derive the mode from it here.
  let isLegacy = $derived(isLegacyConversationId(conversationId));

  // Message state.
  // `rawMessages` holds the events as they come from the applesauce model:
  // decrypted rumors for NIP-17, or raw kind-4 events for legacy (whose
  // plaintext lives on a cached symbol, resolved in the `messages` derivation).
  /** @type {any[]} */
  let rawMessages = $state.raw([]);
  // Legacy-only: ids whose NIP-04 decrypt threw, so the thread renders a
  // placeholder instead of a blank bubble. Reset on conversation switch.
  /** @type {Set<string>} */
  let failedLegacyIds = $state.raw(new Set());
  // Legacy-only: bumped after an async unlock resolves. unlockLegacyMessage
  // writes plaintext to a non-reactive symbol cache without re-emitting the
  // model, so the `messages` derivation must be retriggered explicitly or the
  // freshly-decrypted bubbles stay blank until the next open.
  let legacyDecryptTick = $state(0);
  // NIP-17 only: private reactions (kind 7 rumors), keyed by the target
  // message's rumor id. Map, so $state.raw per the project's reactivity rule.
  let reactionsByTarget = $state.raw(new Map());
  let newMessage = $state('');
  let isSending = $state(false);
  /** @type {any} */
  let replyingTo = $state(null);
  /** @type {ReturnType<typeof ChatComposer> | undefined} */
  let messageInput = $state(undefined);

  // Files from the 📎 picker, a paste or a drop: each one is encrypted,
  // uploaded and sent at once as its own NIP-17 kind-15 message (a file
  // message carries no text, so the draft stays as it is). Legacy NIP-04
  // threads have no such message kind.
  let sendingFiles = $state(false);
  /** @param {File[]} files */
  async function sendFiles(files) {
    const user = getActiveUser();
    if (!user?.signer || files.length === 0) return;
    if (isLegacy) {
      showToast(m.dm_attach_legacy_unsupported(), 'warning');
      return;
    }
    sendingFiles = true;
    try {
      // Lazy: the Blossom SDK and the publish pipeline behind it are only
      // needed once someone actually sends a file from a DM thread.
      const { uploadEncryptedDmFile } = await import('$lib/helpers/dm-file-upload.js');
      const recipients = participants.filter((p) => p !== user.pubkey);
      for (const file of files) {
        const max = runtimeConfig.blossom?.maxFileSize;
        if (max && file.size > max) {
          showToast(
            m.chat_attach_error_too_large({ size: Math.round(max / (1024 * 1024)) }),
            'error'
          );
          continue;
        }
        let info;
        try {
          info = await uploadEncryptedDmFile(file, { signer: user.signer });
        } catch (err) {
          console.error('DM file upload failed:', err);
          showToast(m.chat_attach_error_upload_failed(), 'error');
          continue;
        }
        try {
          await sendWrappedDm(recipients, '', {
            action: SendWrappedFile,
            args: [participants, info]
          });
        } catch (err) {
          console.error('Failed to send DM file:', err);
          showToast(m.dm_send_failed(), 'error');
        }
      }
    } finally {
      sendingFiles = false;
    }
  }
  // Custom emoji state
  const getUserEmojiSets = useUserEmojiSets();
  let customEmojiSets = $derived(getUserEmojiSets());

  // Track last-marked timestamp to avoid redundant markConversationAsRead calls
  // (plain let, not $state, to avoid reactive tracking)
  let lastMarkedTimestamp = 0;

  // Subscribe to conversation messages.
  // Locally-sent gift wraps are added to EventStore by actionRunnerOptimistic and
  // expose their rumor synchronously via getGiftWrapRumor() (see applesauce
  // gift-wrap symbol contract — covered by giftwrap-rumor-contract.test.js),
  // so we don't need a parallel "pending" optimistic state.
  $effect(() => {
    const user = getActiveUser();
    if (!user || !conversationId) return;

    lastMarkedTimestamp = 0; // Reset on conversation switch
    failedLegacyIds = new Set();

    if (isLegacy) {
      // Legacy NIP-04 thread: subscribe to the kind-4 group for the single
      // correspondent and store the raw events. The service NIP-04-decrypts
      // each one (it holds the signer); unlock writes plaintext back to the
      // EventStore and re-emits, so locked messages resolve on a later tick.
      // Ids that fail to decrypt are tracked so the derivation can flag them.
      const correspondent = participants.find((p) => p !== user.pubkey) ?? participants[0];
      // Backfill the peer's inbound kind-4 history from *their* relays. The
      // standing gift-wrap subscription only covers the user's own relays, so
      // a NIP-04-only peer's messages (published to their write relays) would
      // otherwise never reach the store. Fire-and-forget; the model emits again
      // as events land.
      fetchLegacyConversationHistory(user.pubkey, correspondent);
      const sub = eventStore
        .model(LegacyMessagesGroup, user.pubkey, correspondent)
        .subscribe((msgs) => {
          // timeline is newest-first; reverse to oldest-first for display
          const list = (msgs || []).toReversed();
          rawMessages = list;
          ensureLegacyMessagesUnlocked(list).then((failed) => {
            if (failed.size > 0) failedLegacyIds = new Set([...failedLegacyIds, ...failed]);
            // Retrigger the derivation so newly-cached plaintext is read, even
            // when nothing failed (the unlock mutates a non-reactive cache).
            legacyDecryptTick++;
          });
        });
      return () => sub.unsubscribe();
    }

    // DmThreadModel's untyped params (wrapped-dm.js) leave its return type as
    // `{}` under checkJs; cast the observable so the callback stays typed
    // here without touching that file (Task 3's, out of scope for this change).
    const sub = /**
     * @type {import('rxjs').Observable<
     *   { messages: any[], reactionsByTarget: Map<string, any[]> }
     * >}
     */ (eventStore.model(DmThreadModel, user.pubkey, participants)).subscribe((out) => {
      rawMessages = out.messages; // already oldest-first
      reactionsByTarget = out.reactionsByTarget;
    });

    return () => sub.unsubscribe();
  });

  // Resolve the rendered message list. For legacy threads the plaintext lives on
  // a cached symbol set asynchronously by the unlock flow; the unlock re-emits
  // the model via notifyEventUpdate, and `legacyDecryptTick` is a belt-and-braces
  // retrigger for the case where the cached plaintext lands without a fresh
  // emission. `failedLegacyIds` covers the decrypt-failure case. Cached content
  // that still looks like NIP-04 ciphertext (a bad/stale cache entry) is treated
  // as a failed decrypt so we never render raw ciphertext. NIP-17 rumors are
  // already plaintext, passed through.
  /** @type {any[]} */
  let messages = $derived.by(() => {
    if (!isLegacy) return rawMessages;
    void legacyDecryptTick; // dependency: retrigger after an async unlock resolves
    return rawMessages.map((ev) => {
      const cached = getEncryptedContent(ev);
      const isStaleCiphertext = looksLikeNip04Ciphertext(cached);
      const plaintext = isStaleCiphertext ? undefined : cached;
      const decryptFailed =
        isStaleCiphertext || (plaintext === undefined && failedLegacyIds.has(ev.id));
      return normalizeLegacyMessage(ev, plaintext ?? '', decryptFailed);
    });
  });

  // Prefetch recipients' kind 10050 DM relays into the EventStore as soon as the
  // conversation opens, so by send time SendWrappedMessage can route gift wraps
  // to the recipient's chosen relays (it resolves relays from the store only).
  $effect(() => {
    const user = getActiveUser();
    if (!user) return;
    const recipients = participants.filter((p) => p !== user.pubkey);
    if (recipients.length === 0) return;
    ensureRecipientDmRelays(recipients).catch((err) =>
      console.warn('[dm] recipient relay prefetch failed', err)
    );
  });

  // Mark conversation as read when messages load or update
  $effect(() => {
    if (messages.length > 0 && conversationId) {
      const latestTimestamp = messages[messages.length - 1]?.created_at;
      if (latestTimestamp && latestTimestamp > lastMarkedTimestamp) {
        lastMarkedTimestamp = latestTimestamp;
        markConversationAsRead(conversationId, latestTimestamp);
      }
    }
  });

  // Profile loading for participants + message authors
  const getProfiles = useProfileMap(() => [...participants, ...messages.map((msg) => msg.pubkey)]);
  let userProfiles = $derived(getProfiles());

  // Group messages by date
  let groupedMessages = $derived(groupMessagesByDate(messages));

  // The "new messages" line stays where the read marker stood when this
  // conversation was opened: read once per conversation, never tracked.
  const readAtOpen = $derived.by(() => {
    const id = conversationId;
    return untrack(() => getConversationReadAt(id));
  });
  const unreadFromId = $derived(firstUnreadId(messages, readAtOpen, getActiveUser()?.pubkey));

  /**
   * What a message shows in place of its text, if anything.
   * @param {any} message
   */
  function cardOf(message) {
    if (message.decryptFailed) return { failed: true };
    if (isDmFileRumor(message)) return { file: true };
    const invite = parseGroupInvite(message.content);
    if (invite) return { invite };
    const callInvite = parseCallInvite(message.content, location.origin);
    return callInvite ? { callInvite } : null;
  }

  /** @param {any} message */
  function replyTo(message) {
    replyingTo = message;
    messageInput?.focus();
  }

  /** @param {string} pubkey */
  function getUserDisplayName(pubkey) {
    return getDisplayName(pubkey, userProfiles.get(pubkey));
  }

  // Auto-scroll
  /** @type {HTMLElement} */
  let chatContainer;
  let prevMessageCount = 0;
  let atBottom = $state(true);
  function jumpToBottom() {
    if (chatContainer) chatContainer.scrollTop = chatContainer.scrollHeight;
    atBottom = true;
  }
  $effect(() => {
    const totalCount = messages.length;
    if (chatContainer && totalCount > 0) {
      const isNewMessage = totalCount > prevMessageCount;
      if (prevMessageCount === 0 || (isNewMessage && isNearBottom(chatContainer))) {
        requestAnimationFrame(() => {
          if (chatContainer) chatContainer.scrollTop = chatContainer.scrollHeight;
        });
      }
      prevMessageCount = totalCount;
    }
  });

  async function sendMessage() {
    const user = getActiveUser();
    if (!user || !newMessage.trim()) return;

    const content = newMessage.trim();
    newMessage = '';
    isSending = true;

    try {
      if (isLegacy) {
        // Legacy NIP-04 reply: send a kind-4 back to the correspondent so their
        // (NIP-04-only) client can read it. ensureRecipientDmRelays loads the
        // correspondent's kind 10002/10050 into the store so SendLegacyMessage
        // can route to their inbox relays. The signed kind-4 is added to the
        // EventStore by the action runner; the service decrypts our own outgoing
        // message on the next tick so it renders.
        const correspondent = participants.find((p) => p !== user.pubkey) ?? participants[0];
        await ensureRecipientDmRelays([correspondent]);
        if (replyingTo) {
          await actionRunnerOptimistic.run(ReplyToLegacyMessage, replyingTo, content);
        } else {
          await actionRunnerOptimistic.run(SendLegacyMessage, correspondent, content);
        }
      } else {
        // sendWrappedDm settles both relay lists first: ours so replies can
        // reach us if we predate the signup-time default, and the recipients'
        // so the action can route the gift wrap per NIP-17 (the prefetch effect
        // may not have settled yet).
        //
        // actionRunnerOptimistic returns as soon as the gift wrap is signed and
        // added to EventStore — WrappedMessagesGroup picks it up immediately via
        // the synchronous rumor symbol, giving the user instant feedback without
        // a parallel pending state. Relay publish runs in the background.
        const recipients = participants.filter((p) => p !== user.pubkey);
        // NIP-30: the custom emojis the text still references become emoji tags
        const emojis = customEmojisIn(content, customEmojiSets);
        if (replyingTo) {
          await sendWrappedDm(recipients, content, {
            action: ReplyToWrappedMessage,
            args: [replyingTo, content, { emojis }]
          });
        } else {
          // The action still gets the full participant list — a group wrap is
          // addressed to everyone, including us — but only the others need a
          // relay-list lookup.
          await sendWrappedDm(recipients, content, {
            action: SendWrappedMessage,
            args: [participants, content, { emojis }]
          });
        }
      }
      replyingTo = null;
    } catch (err) {
      console.error('Failed to send DM:', err);
      newMessage = content;
      showToast(m.dm_send_failed(), 'error');
    } finally {
      isSending = false;
    }
  }

  // Quick call: a room for this one call on the deployment's groups relay,
  // offered one-to-one and only when that relay hosts calls at all. Whether
  // this account may create a room there is the relay's answer on the click.
  let callRelay = $state('');
  let startingCall = $state(false);
  $effect(() => {
    const relay = getGroupsRelays()[0];
    const me = getActiveUser()?.pubkey;
    if (!relay || isLegacy || participants.filter((p) => p !== me).length !== 1) {
      callRelay = '';
      return;
    }
    let alive = true;
    probeRelayAvSupport(relay).then((ok) => {
      if (alive) callRelay = ok ? relay : '';
    });
    return () => {
      alive = false;
    };
  });

  async function startCall() {
    const user = getActiveUser();
    if (!user?.signer || startingCall || !callRelay) return;
    startingCall = true;
    try {
      await callFromConversation({
        relay: callRelay,
        user,
        origin: location.origin,
        name: m.dm_quick_call_room_name(),
        join: async (pointer, url) => {
          const peer = participants.find((p) => p !== user.pubkey);
          if (peer) rememberCallOrigin(pointer, peer);
          await joinGroupCallWithConfirm(pointer, user, {
            title: m.dm_quick_call_room_name(),
            href: url.slice(location.origin.length),
            quick: true
          });
          const call = getGroupCallState();
          return call.activeKey === channelKey(pointer) && call.phase !== 'error';
        },
        send: (url) => {
          const content = `${m.dm_quick_call_message()}\n${url}`;
          return sendWrappedDm(
            participants.filter((p) => p !== user.pubkey),
            content,
            { action: SendWrappedMessage, args: [participants, content, { emojis: [] }] }
          );
        }
      });
    } catch (err) {
      console.error('Quick call failed:', err);
      const reason = err instanceof Error ? err.message : String(err);
      showToast(
        isRelayMembershipRequired(err)
          ? m.community_groups_relay_membership_required()
          : /too many ephemeral/i.test(reason)
            ? m.dm_quick_call_too_many()
            : m.dm_quick_call_failed(),
        'error'
      );
    } finally {
      startingCall = false;
    }
  }

  /**
   * Get the conversation display name (other participants).
   * @returns {string}
   */
  function getHeaderName() {
    const user = getActiveUser();
    const others = participants.filter((p) => p !== user?.pubkey);
    if (others.length === 0) return m.dm_self_note();
    return others.map((p) => getDisplayName(p, userProfiles.get(p))).join(', ');
  }

  /**
   * Get the primary other participant's pubkey for the header avatar.
   * @returns {string | undefined}
   */
  function getHeaderPubkey() {
    const activeUser = getActiveUser();
    const others = participants.filter((p) => p !== activeUser?.pubkey);
    return others[0] || participants[0];
  }

  let blockError = $state(false);

  /**
   * Add or remove the correspondent from the NIP-51 mute list (kind 10000).
   * @param {string} pubkey
   * @param {boolean} blocked
   */
  async function toggleBlock(pubkey, blocked) {
    blockError = false;
    try {
      await (blocked ? unmuteUser(pubkey) : muteUser(pubkey));
    } catch (err) {
      console.error('[dm] failed to update mute list:', err);
      blockError = true;
    }
  }
</script>

<div class="flex h-full min-h-0 flex-col">
  <!-- Thread header -->
  <div class="flex items-center gap-2 px-4 py-3">
    {#if onBack}
      <button class="btn btn-circle btn-ghost btn-sm" onclick={onBack}>
        <ChevronLeftIcon class_="h-5 w-5" />
      </button>
    {/if}
    {#if getHeaderPubkey()}
      {@const headerPubkey = getHeaderPubkey() ?? ''}
      <ProfileAvatar
        pubkey={headerPubkey}
        profile={userProfiles.get(headerPubkey)}
        size="sm"
        linkToProfile
        showHoverCard
      />
    {/if}
    <h3 class="flex min-w-0 flex-1 items-center gap-1.5 font-bold">
      {#if getHeaderPubkey()}
        <a href={resolve(profileLink(getHeaderPubkey() ?? ''))} class="truncate hover:underline">
          {getHeaderName()}
        </a>
        <OfficialBadge pubkey={getHeaderPubkey()} />
      {:else}
        <span class="truncate">{getHeaderName()}</span>
      {/if}
    </h3>
    {#if getHeaderPubkey() && getHeaderPubkey() !== getActiveUser()?.pubkey}
      {@const headerPubkey = getHeaderPubkey() ?? ''}
      {@const blocked = getMutedPubkeys().has(headerPubkey)}
      <button
        class="btn shrink-0 btn-ghost btn-xs {blocked ? '' : 'text-error'}"
        onclick={() => toggleBlock(headerPubkey, blocked)}
      >
        {blocked ? m.dm_unblock_sender() : m.dm_block_sender()}
      </button>
    {/if}
  </div>

  {#if blockError}
    <div class="px-4 py-2 text-sm text-error">{m.dm_block_failed()}</div>
  {/if}

  <!-- Legacy (NIP-04) insecure notice -->
  {#if isLegacy}
    <div
      class="flex items-start gap-2 border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs text-base-content/80"
      role="note"
    >
      <AlertIcon class_="mt-0.5 h-4 w-4 shrink-0 text-warning" />
      <span>{m.dm_legacy_insecure_banner()}</span>
    </div>
  {/if}

  <!-- Messages -->
  <div
    bind:this={chatContainer}
    class="flex-1 space-y-1 overflow-y-auto px-4 py-2"
    onscroll={() => (atBottom = isNearBottom(chatContainer))}
  >
    {#if messages.length === 0}
      <div class="py-8 text-center text-base-content/50">
        {m.dm_no_messages()}
      </div>
    {:else}
      <ChatMessageList items={groupedMessages} {unreadFromId}>
        {#snippet row(/** @type {any} */ message)}
          {@const isOwnMessage = message.pubkey === getActiveUser()?.pubkey}
          {@const parentId = isLegacy
            ? getLegacyMessageParent(message)
            : getWrappedMessageParent(message)}
          {@const parent = parentId ? messages.find((msg) => msg.id === parentId) : null}
          {@const card = cardOf(message)}
          {@const messageReactions = reactionsByTarget.get(message.id) ?? []}
          <div
            use:swipeable={{
              onSwipe: () => replyTo(message),
              direction: isOwnMessage ? 'left' : 'right'
            }}
          >
            <ChatMessageRow
              {message}
              {isOwnMessage}
              displayName={getUserDisplayName(message.pubkey)}
              timestamp={formatMessageTimestamp(message.created_at)}
              profile={userProfiles.get(message.pubkey)}
              replyPreview={parent
                ? { displayName: getUserDisplayName(parent.pubkey), content: parent.content }
                : null}
              onReply={replyTo}
              replyTitle={m.groups_reply()}
              showContent={!card}
              reactionsEmpty={messageReactions.length === 0}
            >
              {#snippet attachments()}
                {#if card?.failed}
                  <span class="text-sm text-base-content/50 italic">{m.dm_decrypt_failed()}</span>
                {:else if card?.file}
                  <div data-testid="dm-file-bubble"><DmFileMessage rumor={message} /></div>
                {:else if card?.invite}
                  <GroupInviteCard invite={card.invite} />
                {:else if card?.callInvite}
                  <CallInviteCard
                    invite={card.callInvite}
                    sentAt={message.created_at}
                    peer={getHeaderPubkey()}
                  />
                {/if}
              {/snippet}
              {#snippet reactions()}
                {#if messageReactions.length}
                  <div class="flex flex-wrap gap-1" data-testid="dm-message-reactions">
                    {#each messageReactions as reaction (reaction.id)}
                      <span class="badge badge-ghost badge-sm"
                        >{reactionDisplayContent(reaction)}</span
                      >
                    {/each}
                  </div>
                {/if}
              {/snippet}
            </ChatMessageRow>
          </div>
        {/snippet}
      </ChatMessageList>
      {#if !atBottom}<ChatJumpButton onclick={jumpToBottom} />{/if}
    {/if}
  </div>

  <!-- Legacy (NIP-04) replies are allowed too: we send a kind-4 back so the
       correspondent's client (e.g. Primal, which only reads NIP-04) can see it.
       The insecure banner above keeps the metadata trade-off explicit. -->
  <!-- Spacer for fixed input on mobile -->
  <div class="h-28 shrink-0 lg:hidden"></div>

  <!-- Input: fixed on mobile (above tab bar), relative on desktop -->
  <div
    class="fixed right-0 bottom-[4.5rem] left-0 z-40 bg-base-100 lg:relative lg:bottom-auto lg:z-auto lg:bg-transparent"
  >
    <ChatComposer
      bind:this={messageInput}
      bind:value={newMessage}
      {customEmojiSets}
      placeholder={m.dm_input_placeholder()}
      sending={isSending}
      onSubmit={sendMessage}
      replyTo={replyingTo && {
        content: replyingTo.content,
        name: getUserDisplayName(replyingTo.pubkey)
      }}
      onCancelReply={() => (replyingTo = null)}
      onAttachFiles={sendFiles}
      pasteOnly={isLegacy}
      uploading={sendingFiles}
      testid="dm-input"
    >
      {#snippet actions()}
        {#if callRelay}
          <button
            type="button"
            class="btn btn-circle shrink-0 btn-ghost btn-sm"
            data-testid="dm-quick-call"
            title={m.dm_quick_call_start()}
            aria-label={m.dm_quick_call_start()}
            onclick={startCall}
            disabled={startingCall}
          >
            {#if startingCall}
              <span class="loading loading-xs loading-spinner"></span>
            {:else}
              <VideoIcon class_="h-5 w-5" title="" />
            {/if}
          </button>
        {/if}
      {/snippet}
    </ChatComposer>
  </div>
</div>
