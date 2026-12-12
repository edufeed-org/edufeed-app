/**
 * Generic community content loader factory.
 * Extracts the shared loading pattern used by community content views:
 * 1. Direct content (h-tagged events from content relays + community relays)
 * 2. NIP-18 reposts (kind 6/16 with h-tag targeting the community)
 * 3. Targeted publications (kind 30222 from communikey relays) — legacy, read-only
 * 4. Reference resolution for both reposts and legacy shares
 */
import { pool, eventStore } from '$lib/stores/nostr-infrastructure.svelte';
import { TimelineModel } from 'applesauce-core/models';
import { debounceTime } from 'rxjs/operators';
import { getTagValue } from 'applesauce-core/helpers';
import { parseAddressPointerFromATag } from '$lib/helpers/nostrUtils.js';
import { addressLoader, fetchEvents } from './base.js';
import { loadReferencedEvent } from './referenced-event.js';
import { communityTargetedPublicationsLoader } from './targeted-publications.js';
import { getCommunityGlobalRelays } from '$lib/helpers/communityRelays.js';
import { getAllLookupRelays } from '$lib/helpers/relay-helper.js';
import { fetchEventsByIds, resolveRepostReferences } from '$lib/helpers/repost-resolution.js';

/** How long the repost model must be quiet before its references are resolved. */
const REPOST_BATCH_MS = 300;

/**
 * Create a community content loader for any content type.
 *
 * Note: this loader does NOT apply curated/WoT author filtering. Community
 * content is already scoped by `#h:[communityPubkey]` — h-tag membership IS
 * the curation. Layering an `authors:` restriction on top would exclude
 * legitimate community members' content at the relay layer (while the
 * matching model has no author restriction, masking the bug until the events
 * get into EventStore via another path, e.g. visiting the author's profile).
 *
 * @param {number[]} kinds - Event kinds to load (e.g. [30142], [30301], [30023])
 * @param {() => string[]} getRelays - Function returning relay URLs for this content type
 * @returns {(communityPubkey: string) => { subscriptions: Map<string, any>, cleanup: () => void }}
 */
export function createCommunityContentLoader(kinds, getRelays) {
  const kTagStrings = kinds.map(String);

  return function (communityPubkey) {
    const subscriptions = new Map();

    if (!communityPubkey) {
      return { subscriptions, cleanup: () => {} };
    }

    const appRelays = getRelays();

    // Merge app relays with the community's own relays from its kind 10222 event.
    const communityEvent = eventStore.getReplaceable(10222, communityPubkey);
    const communityRelays = getCommunityGlobalRelays(communityEvent);
    const relays = [...new Set([...appRelays, ...communityRelays])];

    // Broad relay set for reference resolution — includes all app + fallback relays
    const lookupRelays = [...new Set([...getAllLookupRelays(), ...communityRelays])];

    // 1. Direct community content (events with h-tag matching community).
    // h-tag scoping IS the curation — do NOT add an `authors:` restriction.
    subscriptions.set(
      'direct',
      fetchEvents(
        relays,
        { kinds, '#h': [communityPubkey], limit: 50 },
        { cache: true }
      ).subscribe()
    );

    // 2. NIP-18 reposts (kind 6/16 with h-tag targeting this community)
    // Reposts are published to the author's write relays (outbox model), not content-type relays.
    // Use broad relay set to discover them.
    subscriptions.set(
      'reposts',
      fetchEvents(
        lookupRelays,
        { kinds: [6, 16], '#h': [communityPubkey], limit: 50 },
        { cache: true }
      ).subscribe()
    );

    // 3. Legacy targeted publications (kind 30222) — backward compat
    const targetedPubSub = communityTargetedPublicationsLoader(communityPubkey, kinds).subscribe();
    subscriptions.set('targetedPublications', targetedPubSub);

    // 4a. Watch legacy 30222 shares and load referenced content on-demand
    const loadedEventIds = new Set();
    const loadedAddresses = new Set();

    const legacyReferencedSub = eventStore
      .model(TimelineModel, {
        kinds: [30222],
        '#p': [communityPubkey],
        '#k': kTagStrings,
        limit: 100
      })
      .subscribe((shareEvents) => {
        const newEventIds = [];

        for (const shareEvent of shareEvents) {
          const eTag = getTagValue(shareEvent, 'e');
          const aTag = getTagValue(shareEvent, 'a');

          if (eTag && !loadedEventIds.has(eTag)) {
            loadedEventIds.add(eTag);
            newEventIds.push(eTag);
          }
          if (aTag && !loadedAddresses.has(aTag)) {
            loadedAddresses.add(aTag);
            const parsed = parseAddressPointerFromATag(aTag);
            if (parsed) {
              addressLoader({
                kind: parsed.kind,
                pubkey: parsed.pubkey,
                identifier: parsed.identifier,
                relays: lookupRelays
              }).subscribe();
            }
          }
        }

        const sub = fetchEventsByIds(newEventIds, lookupRelays, { pool, eventStore });
        if (sub) subscriptions.set(`refById-${Date.now()}`, sub);
      });
    subscriptions.set('legacyReferenced', legacyReferencedSub);

    // 4b. Watch NIP-18 reposts and load referenced content on-demand
    const repostLoadedEventIds = new Set();
    const repostLoadedAddresses = new Set();

    const repostReferencedSub = eventStore
      .model(TimelineModel, {
        kinds: [6, 16],
        '#h': [communityPubkey],
        limit: 100
      })
      // Reposts arrive one by one and the model emits for each: resolved per
      // emission, every repost was its own REQ on every lookup relay (3,100
      // single-id REQs on a home page load). A short pause collects them.
      .pipe(debounceTime(REPOST_BATCH_MS))
      .subscribe((repostEvents) => {
        const subs = resolveRepostReferences(repostEvents, {
          eventStore,
          pool,
          loadReferenced: loadReferencedEvent,
          relays: lookupRelays,
          loadedIds: repostLoadedEventIds,
          loadedAddresses: repostLoadedAddresses
        });
        for (const sub of subs) {
          subscriptions.set(`repostRef-${Date.now()}-${Math.random()}`, sub);
        }
      });
    subscriptions.set('repostReferenced', repostReferencedSub);

    function cleanup() {
      subscriptions.forEach((sub) => {
        if (sub && typeof sub.unsubscribe === 'function') {
          sub.unsubscribe();
        }
      });
      subscriptions.clear();
    }

    return { subscriptions, cleanup };
  };
}
