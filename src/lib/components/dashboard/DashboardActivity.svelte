<!--
  DashboardActivity — "Aktivität" in Meine Inhalte: the content
  the user reacted to (kind 7/17) or commented on (kind 1111), newest first.
  Store first: rows render from the EventStore, the relay answers only add to it.
-->
<script>
  import { TimelineModel } from 'applesauce-core/models';
  import { fetchEvents } from '$lib/loaders/base.js';
  import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
  import { getWriteRelays } from '$lib/services/relay-service.svelte.js';
  import { formatRelativeTime } from '$lib/helpers/calendar.js';
  import { ACTIVITY_KINDS, activityTarget, reactionDisplay } from '$lib/helpers/my-activity.js';
  import NostrIdentifier from '$lib/components/shared/NostrIdentifier.svelte';
  import * as m from '$lib/paraglide/messages';

  /** @type {{ pubkey: string }} */
  let { pubkey } = $props();

  const PAGE = 50;

  /** @type {any[]} $state.raw: Nostr events */
  let events = $state.raw([]);
  let isLoading = $state(true);
  let isLoadingMore = $state(false);
  let exhausted = $state(false);

  /** @type {string[]} */
  let relays = [];

  let rows = $derived(
    events.flatMap((event) => {
      const target = activityTarget(event);
      return target ? [{ event, target }] : [];
    })
  );

  $effect(() => {
    if (!pubkey) return;
    events = [];
    isLoading = true;
    exhausted = false;
    let cancelled = false;
    /** @type {import('rxjs').Subscription[]} */
    const subs = [];

    subs.push(
      eventStore
        .model(TimelineModel, { kinds: ACTIVITY_KINDS, authors: [pubkey] })
        .subscribe((loaded) => {
          // Read `loaded`, not `events`: the store emits synchronously inside this effect.
          events = loaded || [];
          if (loaded?.length) isLoading = false;
        })
    );

    // publishEvent always writes reactions and comments to the author's
    // NIP-65 write relays, so those hold the complete history.
    getWriteRelays(pubkey).then((writeRelays) => {
      if (cancelled) return;
      relays = writeRelays;
      if (relays.length === 0) {
        isLoading = false;
        return;
      }
      subs.push(
        fetchEvents(relays, { kinds: ACTIVITY_KINDS, authors: [pubkey], limit: PAGE }).subscribe({
          complete: () => (isLoading = false)
        })
      );
    });

    return () => {
      cancelled = true;
      subs.forEach((s) => s.unsubscribe());
    };
  });

  function loadMore() {
    const oldest = events.at(-1)?.created_at;
    if (!oldest || relays.length === 0) return;
    isLoadingMore = true;
    let received = 0;
    fetchEvents(relays, {
      kinds: ACTIVITY_KINDS,
      authors: [pubkey],
      until: oldest - 1,
      limit: PAGE
    }).subscribe({
      next: () => received++,
      complete: () => {
        isLoadingMore = false;
        if (received === 0) exhausted = true;
      }
    });
  }
</script>

<section data-testid="dashboard-activity" class="flex flex-col gap-4">
  {#if rows.length === 0}
    {#if isLoading}
      <div class="flex justify-center py-12">
        <span class="loading loading-md loading-spinner text-primary"></span>
      </div>
    {:else}
      <p class="py-12 text-center text-base-content/60" data-testid="activity-empty">
        {m.mycontent_activity_empty()}
      </p>
    {/if}
  {:else}
    <ul class="flex flex-col gap-4">
      {#each rows as { event, target } (event.id)}
        <li class="rounded-box border border-base-300 bg-base-100 p-3" data-testid="activity-row">
          <div class="mb-2 flex items-start gap-2 text-sm">
            {#if event.kind === 1111}
              <span class="font-medium">{m.mycontent_activity_commented()}</span>
            {:else}
              {@const r = reactionDisplay(event)}
              <span class="font-medium">{m.mycontent_activity_reacted()}</span>
              {#if 'image' in r}
                <img src={r.image} alt=":{r.shortcode}:" class="h-5 w-5 object-contain" />
              {:else}
                <span>{r.text}</span>
              {/if}
            {/if}
            <span class="ml-auto shrink-0 text-base-content/50">
              {formatRelativeTime(event.created_at)}
            </span>
          </div>
          {#if event.kind === 1111 && event.content}
            <p class="mb-2 line-clamp-3 text-sm whitespace-pre-line text-base-content/80">
              {event.content}
            </p>
          {/if}
          {#if 'identifier' in target}
            <NostrIdentifier identifier={target.identifier} />
          {:else}
            <a
              href={target.url}
              target="_blank"
              rel="noopener noreferrer"
              class="link text-sm break-all link-primary">{target.url}</a
            >
          {/if}
        </li>
      {/each}
    </ul>
    {#if !exhausted}
      <button
        class="btn self-center btn-ghost btn-sm"
        onclick={loadMore}
        disabled={isLoadingMore}
        data-testid="activity-load-more"
      >
        {#if isLoadingMore}<span class="loading loading-xs loading-spinner"></span>{/if}
        {m.mycontent_activity_load_more()}
      </button>
    {/if}
  {/if}
</section>
