<!--
  One content section of a NIP-29 host: the threads, articles or calendar
  events the relay stores beside its channels. Read-only.

  The list comes straight from the relay and stays in this component — see
  host-content.js. A thread or article row links to the normal detail page
  (which loads that one event by its address); a calendar event is shown in
  full here and has no link, because opening it would put a foreign relay's
  event on the app's own calendar.
-->
<script>
  import { getDisplayName } from 'applesauce-core/helpers';
  import { hostSection$ } from '$lib/groups/host-content.svelte.js';
  import { useProfileMap } from '$lib/stores/profile-map.svelte.js';
  import { encodeEventBech32 } from '$lib/helpers/nostrUtils.js';
  import { validateAndTransformCalendarEvents } from '$lib/helpers/eventUtils.js';
  import { formatCalendarDate, formatRelativeTime, isAllDayEvent } from '$lib/helpers/calendar.js';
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
  /** @param {string} pubkey */
  const authorName = (pubkey) => getDisplayName(profiles.get(pubkey), pubkey.slice(0, 8) + '…');

  /** @param {any} event @param {string} name */
  const tag = (event, name) =>
    event.tags.find((/** @type {string[]} */ t) => t[0] === name)?.[1] ?? '';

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

  /** @param {any} e a CalendarEvent */
  function when(e) {
    const allDay = isAllDayEvent(e);
    const start = new Date(e.start * 1000);
    const date = formatCalendarDate(start, 'long', { utc: allDay });
    return allDay ? date : `${date}, ${formatCalendarDate(start, 'time')}`;
  }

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
      {#each calendar as e (e.id)}
        <article class="rounded-xl bg-base-100 p-4" data-testid="host-content-row">
          <p class="text-sm font-semibold text-primary">{when(e)}</p>
          <h2 class="font-semibold">{e.title}</h2>
          {#if e.location}
            <p class="text-sm break-words text-base-content/70">{e.location}</p>
          {/if}
          {#if e.summary}
            <p class="mt-1 line-clamp-4 text-sm break-words whitespace-pre-line">{e.summary}</p>
          {/if}
          <p class="mt-2 text-xs text-base-content/60">{authorName(e.pubkey)}</p>
        </article>
      {/each}
    {:else}
      {#each events as event (event.id)}
        {@const title =
          tag(event, 'title') ||
          tag(event, 'subject') ||
          event.content.split('\n')[0].slice(0, 120)}
        {@const teaser = section === 'articles' ? tag(event, 'summary') : event.content}
        <a
          href="/{encodeEventBech32(event, [relay])}"
          class="block overflow-hidden rounded-xl bg-base-100 p-4 transition-colors hover:bg-base-300/50"
          data-testid="host-content-row"
        >
          <h2 class="font-semibold break-words">{title || m.host_content_untitled()}</h2>
          {#if teaser && teaser !== title}
            <p class="mt-1 line-clamp-2 text-sm break-words text-base-content/70">{teaser}</p>
          {/if}
          <p class="mt-2 text-xs text-base-content/60">
            {authorName(event.pubkey)} · {formatRelativeTime(event.created_at)}
          </p>
        </a>
      {/each}
    {/if}
  </div>
</div>
