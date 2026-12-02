<script>
  import { page } from '$app/stores';
  import { resolve } from '$app/paths';
  import {
    getNotifications,
    getUnreadCount,
    getStrangerFollowerCount,
    getStrangerNotifications,
    getUnreadByType,
    markAsRead,
    isNotificationUnread
  } from '$lib/services/inbox-service.svelte.js';
  import {
    getKnownDmConversations,
    getUnreadDmCount,
    isDmConversationUnread
  } from '$lib/services/dm-service.svelte.js';
  import { filterNotificationsByType } from '$lib/helpers/inbox.js';
  import { useProfileMap } from '$lib/stores/profile-map.svelte.js';
  import { useActiveUser } from '$lib/stores/accounts.svelte';
  import InboxItem from '$lib/components/inbox/InboxItem.svelte';
  import InboxDmItem from '$lib/components/inbox/InboxDmItem.svelte';
  import Nip05ReadyRow from '$lib/components/inbox/Nip05ReadyRow.svelte';
  import InboxUnreadChannels from '$lib/components/inbox/InboxUnreadChannels.svelte';
  import EmptyState from '$lib/components/shared/EmptyState.svelte';
  import ReadonlyNotice from '$lib/components/shared/ReadonlyNotice.svelte';
  import * as m from '$lib/paraglide/messages.js';

  const getActiveUser = useActiveUser();

  let activeFilter = $state('all');

  const filters = [
    { key: 'all', label: () => m.inbox_filter_all() },
    { key: 'formRequest', label: () => m.inbox_filter_forms() },
    { key: 'reaction', label: () => m.inbox_filter_reactions() },
    { key: 'wave', label: () => m.inbox_filter_waves() },
    { key: 'comment', label: () => m.inbox_filter_comments() },
    { key: 'reply', label: () => m.inbox_filter_replies() },
    { key: 'mention', label: () => m.inbox_filter_mentions() },
    { key: 'rsvp', label: () => m.inbox_filter_rsvps() }
  ];

  // Two segments: notifications (default) and the DM conversation list.
  // Anything but `messages` falls back to notifications (old links, typos).
  let activeTab = $derived(
    $page.url.searchParams.get('tab') === 'messages' ? 'messages' : 'notifications'
  );
  const tabHref = {
    notifications: resolve('/c/inbox'),
    messages: resolve('/c/inbox') + '?tab=messages'
  };

  // Replies, reactions, comments and mentions from accounts outside the
  // user's network: counted in one line, rows only after a click.
  let showStrangers = $state(false);
  let strangerNotifications = $derived(
    activeTab === 'messages'
      ? []
      : filterNotificationsByType(getStrangerNotifications(), activeFilter)
  );
  let allNotifications = $derived(
    showStrangers ? [...getNotifications(), ...getStrangerNotifications()] : getNotifications()
  );
  let countsByType = $derived(getUnreadByType());

  /**
   * Build merged items list based on active filter.
   * @typedef {{ type: 'notification', event: import('nostr-tools').NostrEvent, timestamp: number }} NotificationItem
   * @typedef {{ type: 'dm', conversation: { id: string, participants: string[], lastMessage: any }, timestamp: number }} DmItem
   * @typedef {NotificationItem | DmItem} InboxItem_
   */
  let mergedItems = $derived.by(() => {
    if (activeTab === 'messages') {
      // Show all DM conversations (both read and unread), sorted by recency
      return getKnownDmConversations().map((conv) => ({
        type: /** @type {const} */ ('dm'),
        conversation: conv,
        timestamp: conv.lastMessage.created_at
      }));
    }

    // For notification-only filters
    const filteredNotifs = filterNotificationsByType(allNotifications, activeFilter);

    /** @type {InboxItem_[]} */
    const items = filteredNotifs.map((event) => ({
      type: /** @type {const} */ ('notification'),
      event,
      timestamp: event.created_at
    }));

    // For "all" filter, merge in unread DM conversations
    if (activeFilter === 'all') {
      const unreadDms = getKnownDmConversations().filter((conv) =>
        isDmConversationUnread(conv.id, conv.lastMessage.created_at, conv.lastMessage.pubkey)
      );
      for (const conv of unreadDms) {
        items.push({
          type: /** @type {const} */ ('dm'),
          conversation: conv,
          timestamp: conv.lastMessage.created_at
        });
      }
    }

    return items.toSorted((a, b) => b.timestamp - a.timestamp);
  });

  // Profile loading for both notification authors and DM participants
  const getProfiles = useProfileMap(() => {
    const user = getActiveUser();
    /** @type {string[]} */
    const pubkeys = [];
    for (const item of mergedItems) {
      if (item.type === 'notification') {
        if (!pubkeys.includes(item.event.pubkey)) pubkeys.push(item.event.pubkey);
      } else {
        for (const p of item.conversation.participants) {
          if (p !== user?.pubkey && !pubkeys.includes(p)) pubkeys.push(p);
        }
      }
    }
    return pubkeys;
  });
  let profiles = $derived(getProfiles());

  /**
   * Get the "other" participant pubkey for a DM conversation.
   * @param {{ participants: string[] }} conv
   * @returns {string}
   */
  function getDmOtherPubkey(conv) {
    const user = getActiveUser();
    return conv.participants.find((p) => p !== user?.pubkey) || conv.participants[0] || '';
  }
</script>

<svelte:head><title>{m.inbox_title()}</title></svelte:head>

<div class="mx-auto max-w-3xl px-4 py-6">
  <ReadonlyNotice />
  <div class="mb-6 flex items-center justify-between">
    <h1 class="text-2xl font-bold">{m.inbox_title()}</h1>
    {#if getUnreadCount() + getUnreadDmCount() > 0}
      <button class="btn text-primary btn-ghost btn-sm" onclick={() => markAsRead()}>
        {m.inbox_mark_all_read()}
      </button>
    {/if}
  </div>

  <!-- Segments: Benachrichtigungen | Nachrichten -->
  <div role="tablist" class="tabs-box mb-4 tabs">
    <a
      role="tab"
      data-testid="inbox-tab-notifications"
      href={tabHref.notifications}
      class="tab gap-2"
      class:tab-active={activeTab === 'notifications'}
    >
      {m.inbox_tab_notifications()}
      {#if getUnreadCount() > 0}
        <span class="badge badge-sm badge-primary">{getUnreadCount()}</span>
      {/if}
    </a>
    <a
      role="tab"
      data-testid="inbox-tab-messages"
      href={tabHref.messages}
      class="tab gap-2"
      class:tab-active={activeTab === 'messages'}
    >
      {m.inbox_tab_messages()}
      {#if getUnreadDmCount() > 0}
        <span class="badge badge-sm badge-primary">{getUnreadDmCount()}</span>
      {/if}
    </a>
  </div>

  {#if activeTab === 'notifications'}
    <!-- Filter pills -->
    <div class="mb-6 flex flex-wrap gap-2">
      {#each filters as filter (filter.key)}
        {@const count =
          filter.key === 'all'
            ? getUnreadCount() + getUnreadDmCount()
            : filter.key === 'formRequest'
              ? (countsByType['formRequest'] || 0) + (countsByType['formResponse'] || 0)
              : countsByType[filter.key] || 0}
        <button
          class="btn btn-sm {activeFilter === filter.key ? 'btn-primary' : 'btn-ghost'}"
          onclick={() => (activeFilter = filter.key)}
        >
          {filter.label()}
          {#if count > 0}
            <span class="ml-1 badge badge-sm badge-primary">{count}</span>
          {/if}
        </button>
      {/each}
    </div>

    {#if activeFilter === 'all'}
      <!-- Not an inbox item (the handle grant is polled, not received as an
        event) — pinned above the list, like the invites row in the dropdown. -->
      <Nip05ReadyRow class_="mb-4 rounded-lg border border-base-300" />
      <InboxUnreadChannels />
    {/if}
  {/if}

  <!-- Notification list -->
  {#if mergedItems.length === 0}
    <EmptyState title={activeTab === 'messages' ? m.dm_no_conversations() : m.inbox_empty()} />
  {:else}
    <div
      class="divide-y divide-base-300 overflow-hidden rounded-lg border border-base-300"
      data-testid="inbox-list"
    >
      {#each mergedItems as item (item.type === 'dm' ? `dm-${item.conversation.id}` : item.event.id)}
        {#if item.type === 'dm'}
          <InboxDmItem
            conversation={item.conversation}
            profile={profiles.get(getDmOtherPubkey(item.conversation))}
            unread={isDmConversationUnread(
              item.conversation.id,
              item.conversation.lastMessage.created_at,
              item.conversation.lastMessage.pubkey
            )}
          />
        {:else}
          <InboxItem
            event={item.event}
            profile={profiles.get(item.event.pubkey)}
            unread={isNotificationUnread(item.event)}
          />
        {/if}
      {/each}
    </div>
  {/if}

  {#if strangerNotifications.length > 0}
    <p class="mt-3 text-sm text-base-content/60" data-testid="inbox-stranger-notifications">
      {m.inbox_stranger_notifications({ count: strangerNotifications.length })}
      ·
      <button
        type="button"
        class="link font-medium link-primary"
        onclick={() => (showStrangers = !showStrangers)}
      >
        {showStrangers
          ? m.inbox_stranger_notifications_hide()
          : m.inbox_stranger_notifications_show()}
      </button>
    </p>
  {/if}

  {#if activeFilter === 'all' && activeTab !== 'messages' && getStrangerFollowerCount() > 0}
    <!-- Strangers get no row: no name, no avatar, no link to their profile. -->
    <p class="mt-3 text-sm text-base-content/60" data-testid="inbox-stranger-followers">
      {m.inbox_stranger_followers({ count: getStrangerFollowerCount() })}
    </p>
  {/if}
</div>
