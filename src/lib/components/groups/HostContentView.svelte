<!--
  One content section of a NIP-29 host: the threads, articles or calendar
  events the relay stores beside its channels. Read-only.

  The list comes straight from the relay and stays in this component — see
  host-content.js. The rows are the app's own cards; opening one loads that
  single event through the normal detail page.
-->
<script>
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import ArticleCard from '$lib/components/article/ArticleCard.svelte';
  import CalendarEventCard from '$lib/components/calendar/CalendarEventCard.svelte';
  import ThreadCard from '$lib/components/thread/ThreadCard.svelte';
  import { hostSection$ } from '$lib/groups/host-content.svelte.js';
  import { useProfileMap } from '$lib/stores/profile-map.svelte.js';
  import { encodeEventBech32 } from '$lib/helpers/nostrUtils.js';
  import { validateAndTransformCalendarEvents } from '$lib/helpers/eventUtils.js';
  import * as m from '$lib/paraglide/messages';

  /** @type {{relay: string, section: import('$lib/groups/host-content.js').HostSection}} */
  let { relay, section } = $props();

  let events = $state.raw(/** @type {any[]} */ ([]));
  let loading = $state(true);

  $effect(() => {
    events = [];
    loading = true;
    const sub = hostSection$(relay, section).subscribe({
      next: (loaded) => (events = loaded),
      complete: () => (loading = false)
    });
    return () => sub.unsubscribe();
  });

  const getProfiles = useProfileMap(() => events.map((e) => e.pubkey));
  const profiles = $derived(getProfiles());

  // Upcoming first (soonest on top), then what is over (latest on top).
  const calendar = $derived.by(() => {
    if (section !== 'calendar') return [];
    const now = Date.now() / 1000;

    const all = validateAndTransformCalendarEvents(events);
    return [
      ...all.filter((e) => (e.end || e.start) >= now),
      ...all.filter((e) => (e.end || e.start) < now).reverse()
    ];
  });

  const titles = {
    threads: m.host_content_threads,
    articles: m.host_content_articles,
    calendar: m.host_content_calendar
  };
  const count = $derived(section === 'calendar' ? calendar.length : events.length);
</script>

<div class="min-h-0 flex-1 overflow-y-auto" data-testid="host-content-{section}">
  <div class="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-6 sm:px-6">
    <h1 class="text-2xl font-extrabold tracking-tight">{titles[section]()}</h1>
    <p class="text-sm text-base-content/70">{m.host_content_lead()}</p>

    {#if loading && count === 0}
      <div class="flex justify-center py-12">
        <span class="loading loading-lg loading-spinner text-primary"></span>
      </div>
    {:else if count === 0}
      <p class="py-12 text-center text-sm opacity-70" data-testid="host-content-empty">
        {m.host_content_empty()}
      </p>
    {:else if section === 'calendar'}
      <div class="flex max-w-full flex-col gap-4 overflow-hidden">
        {#each calendar as e (e.id)}
          <div data-testid="host-content-row">
            <CalendarEventCard event={e} authorProfile={profiles.get(e.pubkey)} />
          </div>
        {/each}
      </div>
    {:else if section === 'articles'}
      <div class="grid grid-cols-1 gap-6 md:grid-cols-2">
        {#each events as article (article.id)}
          <div data-testid="host-content-row">
            <ArticleCard {article} authorProfile={profiles.get(article.pubkey) || null} />
          </div>
        {/each}
      </div>
    {:else}
      <div class="divide-y divide-base-300">
        {#each events as thread (thread.id)}
          <div data-testid="host-content-row">
            <ThreadCard
              {thread}
              authorProfile={profiles.get(thread.pubkey) || null}
              onSelect={() => goto(resolve(`/${encodeEventBech32(thread, [relay])}`))}
            />
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>
