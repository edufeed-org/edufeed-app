<!--
  InboxUnreadChannels — the channels and community chats with messages the
  user has not seen, above the notification list. Each row opens the
  conversation where it lives; nothing is moved here. Renders nothing while
  everything is read. Unread DMs are rows of the list below already.
-->
<script>
  import { resolve } from '$app/paths';
  import { unreadConversations } from '$lib/groups/joined-unread.svelte.js';
  import { hasUnreadChannelMention } from '$lib/groups/channel-mentions.svelte.js';
  import { useChannelMetadata } from '$lib/groups/channel-metadata.svelte.js';
  import { metadataName } from '$lib/groups/unlinked-groups.js';
  import { channelKey } from '$lib/groups/community-pointer.js';
  import { groupHref } from '$lib/groups/groups.js';
  import { useProfileMap } from '$lib/stores/profile-map.svelte.js';
  import { hexToNpub } from '$lib/helpers/pubkey.js';
  import { formatMessageTimestamp, getUserDisplayName } from '$lib/helpers/message-utils.js';
  import ConcordUnreadDot from '$lib/components/shared/ConcordUnreadDot.svelte';
  import { ChatIcon } from '$lib/components/icons';
  import * as m from '$lib/paraglide/messages.js';

  const rows = $derived(unreadConversations());
  const getMetadata = useChannelMetadata(() =>
    rows.flatMap((row) => (row.pointer ? [row.pointer] : []))
  );
  const getProfiles = useProfileMap(() => rows.flatMap((row) => (row.chat ? [row.chat] : [])));
</script>

{#if rows.length > 0}
  <section class="mb-6" aria-labelledby="inbox-unread-channels" data-testid="inbox-unread-channels">
    <h2
      id="inbox-unread-channels"
      class="mb-2 text-xs font-semibold tracking-wide text-base-content/60 uppercase"
    >
      {m.inbox_unread_channels()}
    </h2>
    <div class="divide-y divide-base-300 overflow-hidden rounded-lg border border-base-300">
      {#each rows as row (row.pointer ? channelKey(row.pointer) : `chat:${row.chat}`)}
        {@const pointer = row.pointer}
        <a
          href={pointer
            ? resolve(/** @type {any} */ (groupHref(pointer)))
            : resolve(`/c/${hexToNpub(row.chat ?? '')}?view=chat`)}
          class="flex items-center gap-3 border-l-3 border-primary bg-primary/5 px-4 py-3 no-underline transition-colors hover:bg-base-200/50"
        >
          <span
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-base-300 font-semibold text-base-content/70"
            aria-hidden="true"
          >
            {#if pointer}#{:else}<ChatIcon class_="h-4 w-4" />{/if}
          </span>
          <span class="min-w-0 flex-1 truncate text-sm font-semibold">
            {#if pointer}
              {metadataName(getMetadata().byKey[channelKey(pointer) ?? '']) || pointer.id}
            {:else}
              {getUserDisplayName(row.chat ?? '', getProfiles().get(row.chat ?? ''))}
              <span class="font-normal text-base-content/60">
                · {m.inbox_unread_community_chat()}</span
              >
            {/if}
          </span>
          <time class="shrink-0 text-xs text-base-content/60">{formatMessageTimestamp(row.at)}</time
          >
          <ConcordUnreadDot
            unread
            mentioned={pointer ? hasUnreadChannelMention(pointer.id) : false}
          />
        </a>
      {/each}
    </div>
  </section>
{/if}
