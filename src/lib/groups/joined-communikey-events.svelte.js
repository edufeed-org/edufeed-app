import { TimelineModel } from 'applesauce-core/models';
import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
import { useJoinedCommunitiesList } from '$lib/stores/joined-communities-list.svelte.js';

/**
 * The kind 10222 of the communities I joined, as far as the store has them
 * (the rail loads them) — what `resolveChannelHref` needs to open a channel
 * inside its community. Joined only: a 10222 is self-declared, and a
 * stranger's could name my channel as its root.
 * @returns {() => any[]}
 */
export function useJoinedCommunikeyEvents() {
  const getJoined = useJoinedCommunitiesList();
  let communikeyEvents = $state.raw(/** @type {any[]} */ ([]));
  $effect(() => {
    const authors = getJoined();
    communikeyEvents = [];
    if (authors.length === 0) return;
    const sub = eventStore
      .model(TimelineModel, { kinds: [10222], authors })
      .subscribe((events) => (communikeyEvents = events ?? []));
    return () => sub.unsubscribe();
  });
  return () => communikeyEvents;
}
