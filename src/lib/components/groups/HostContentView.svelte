<!--
  One content section of a NIP-29 host: the threads, articles or calendar
  events the relay stores beside its channels. Read-only.

  The list comes straight from the relay and never enters the shared store —
  see host-content.js. It is shown by the views a community uses for the same
  content (CommunityContentView, CalendarView), fed from the relay instead of
  the store; opening a row loads that single event through its detail page.
-->
<script>
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import ArticleCard from '$lib/components/article/ArticleCard.svelte';
  import ThreadCard from '$lib/components/thread/ThreadCard.svelte';
  import CalendarView from '$lib/components/calendar/CalendarView.svelte';
  import CommunityContentView from '$lib/components/community/views/CommunityContentView.svelte';
  import {
    hostSection$,
    hostThreadsModel,
    hostArticlesModel
  } from '$lib/groups/host-content.svelte.js';
  import { encodeEventBech32 } from '$lib/helpers/nostrUtils.js';
  import { validateAndTransformCalendarEvents } from '$lib/helpers/eventUtils.js';
  import * as m from '$lib/paraglide/messages';

  /** @type {{relay: string, section: import('$lib/groups/host-content.js').HostSection}} */
  let { relay, section } = $props();

  // The relay request is the model's own; there is nothing to load beside it.
  const noLoader = () => ({ subscriptions: new Map(), cleanup: () => {} });

  let calendarEvents = $state.raw(/** @type {any[]} */ ([]));
  $effect(() => {
    if (section !== 'calendar') return;
    calendarEvents = [];
    const sub = hostSection$(relay, 'calendar').subscribe(
      (loaded) => (calendarEvents = validateAndTransformCalendarEvents(loaded))
    );
    return () => sub.unsubscribe();
  });
</script>

<div class="min-h-0 flex-1 overflow-y-auto" data-testid="host-content-{section}">
  {#if section === 'calendar'}
    <CalendarView communityMode events={calendarEvents} title={m.host_content_calendar()} />
  {:else if section === 'articles'}
    <CommunityContentView
      communityPubkey={relay}
      loaderHook={noLoader}
      model={hostArticlesModel}
      loadingText={m.community_articles_loading()}
      emptyTitle={m.community_articles_empty_title()}
      emptyDescription={m.community_articles_empty_description()}
      formatCount={(count) => m.community_articles_count({ count })}
      searchable
      searchPlaceholder={m.community_articles_search_placeholder()}
    >
      {#snippet content(items, authorProfiles)}
        <div class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {#each items as article (article.id)}
            <div data-testid="host-content-row">
              <ArticleCard {article} authorProfile={authorProfiles.get(article.pubkey) || null} />
            </div>
          {/each}
        </div>
      {/snippet}
    </CommunityContentView>
  {:else}
    <CommunityContentView
      communityPubkey={relay}
      loaderHook={noLoader}
      model={hostThreadsModel}
      loadingText={m.community_forum_loading()}
      emptyTitle={m.community_forum_empty_title()}
      emptyDescription={m.community_forum_empty_description()}
      formatCount={(count) => m.community_forum_count({ count })}
      searchable
      searchPlaceholder={m.thread_forum_search_placeholder()}
    >
      {#snippet content(items, authorProfiles)}
        <div class="divide-y divide-base-300">
          {#each items as thread (thread.id)}
            <div data-testid="host-content-row">
              <ThreadCard
                {thread}
                authorProfile={authorProfiles.get(thread.pubkey) || null}
                onSelect={() => goto(resolve(`/${encodeEventBech32(thread, [relay])}`))}
              />
            </div>
          {/each}
        </div>
      {/snippet}
    </CommunityContentView>
  {/if}
</div>
