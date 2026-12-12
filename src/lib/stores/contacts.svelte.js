/**
 * Contacts Store using Svelte 5 runes
 * Manages user's contact list (kind 3 follows) globally across the app
 *
 * Uses applesauce's built-in ContactsModel (returns ProfilePointer[]) instead of
 * a custom model with combineLatest. Profiles are looked up synchronously from
 * EventStore at search time, so contacts appear as soon as kind 3 loads —
 * missing profiles don't block the list.
 */

import { eventStore } from './nostr-infrastructure.svelte.js';
import { createContactListLoader } from '$lib/loaders/contact-list-loader.js';
import { ContactsModel } from 'applesauce-core/models';
import { getProfileContent } from 'applesauce-core/helpers';
import { getWriteRelays } from '$lib/services/relay-service.svelte.js';
import { getRelayListLookupRelays } from '$lib/services/relay-service.svelte.js';
import { refreshFollows } from '$lib/loaders/follows-refresh.js';
import { getProfileLookupRelays } from '$lib/helpers/relay-helper.js';

/**
 * @typedef {Object} EnrichedContact
 * @property {string} pubkey - Contact's public key
 * @property {string|null} name - Profile name
 * @property {string|null} display_name - Display name
 * @property {string|null} picture - Profile picture URL
 * @property {string|null} nip05 - NIP-05 identifier (profile content)
 * @property {string[]} [nip05s] - every NIP-05 address: content field + repeated nip05 tags
 * @property {string|null} about - Profile about/bio
 */

/** @type {string[]} */
let followedPubkeys = $state([]);
let isLoading = $state(false);
let isLoaded = $state(false);
/** Follows whose relay list and profile were asked for in this load. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not rendered
let refreshed = new Set();
/** @type {import('rxjs').Subscription[]} */
let activeSubscriptions = [];

export const contactsStore = {
  get contacts() {
    return followedPubkeys;
  },
  get isLoading() {
    return isLoading;
  },
  get isLoaded() {
    return isLoaded;
  },

  /**
   * Load contacts for the authenticated user
   * @param {string} userPubkey - User's public key
   */
  async loadContacts(userPubkey) {
    if (!userPubkey || isLoading) return;

    isLoading = true;
    isLoaded = false;
    followedPubkeys = [];

    // Clean up any existing subscriptions
    this.clear();

    try {
      // Get user's write relays (outbox model)
      const relays = await getWriteRelays(userPubkey);

      // Step 1: Start background loader to fetch kind 3 event
      const loaderSubscription = createContactListLoader(relays, userPubkey).subscribe();
      activeSubscriptions.push(loaderSubscription);

      // Step 2: Use applesauce ContactsModel — emits ProfilePointer[] immediately
      // (no combineLatest blocking on missing profiles)
      // Also loads profiles for each contact so they're available at search time.
      const modelSubscription = eventStore.model(ContactsModel, userPubkey).subscribe({
        next: (pointers) => {
          const pubkeys = (pointers || []).map((/** @type {{ pubkey: string }} */ p) => p.pubkey);
          followedPubkeys = pubkeys;
          isLoading = false;
          isLoaded = true;

          // Relay lists (kind 10002) and profiles (kind 0) of the follows:
          // the outbox model builds its maps from the relay lists, the
          // contact search reads the profiles. Each follow is asked for once
          // per load (the model re-emits when the list changes), and only
          // for what changed since the last look — see follows-refresh.js.
          const fresh = pubkeys.filter((pk) => !refreshed.has(pk));
          for (const pk of fresh) refreshed.add(pk);
          activeSubscriptions.push(
            refreshFollows(userPubkey, fresh, {
              relayListRelays: getRelayListLookupRelays(),
              profileRelays: getProfileLookupRelays()
            }).subscribe()
          );
        },
        error: (error) => {
          console.error('Error loading contact profiles:', error);
          isLoading = false;
          isLoaded = true;
        }
      });
      activeSubscriptions.push(modelSubscription);
    } catch (error) {
      console.error('Failed to initialize contact loading:', error);
      isLoading = false;
      isLoaded = true;
    }
  },

  /**
   * Search contacts by display name or name
   * Looks up profiles synchronously from EventStore at search time,
   * so missing profiles are skipped rather than blocking the entire list.
   * @param {string} searchTerm - Search query
   * @param {number} [limit=10] - Maximum results to return
   * @returns {EnrichedContact[]} Filtered contacts
   */
  searchContacts(searchTerm, limit = 10) {
    if (!searchTerm || searchTerm.trim().length < 2) {
      return [];
    }

    const term = searchTerm.toLowerCase().trim();

    /** @type {EnrichedContact[]} */
    const results = [];
    for (const pubkey of followedPubkeys) {
      const event = eventStore.getReplaceable(0, pubkey);
      if (!event) continue; // Profile not loaded yet — skip, don't block

      const profile = getProfileContent(event);
      if (!profile) continue;

      const name = (profile.name || '').toLowerCase();
      const displayName = (profile.display_name || '').toLowerCase();
      if (name.includes(term) || displayName.includes(term)) {
        results.push({
          pubkey,
          name: profile.name || null,
          display_name: profile.display_name || null,
          picture: profile.picture || null,
          nip05: profile.nip05 || null,
          about: profile.about || null
        });
      }
      if (results.length >= limit) break;
    }
    return results;
  },

  /**
   * Clear contacts and cleanup subscriptions
   */
  clear() {
    // Unsubscribe from all active subscriptions
    activeSubscriptions.forEach((sub) => {
      try {
        sub.unsubscribe();
      } catch (error) {
        console.error('Error unsubscribing:', error);
      }
    });
    activeSubscriptions = [];

    followedPubkeys = [];
    isLoading = false;
    isLoaded = false;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- bookkeeping, not rendered
    refreshed = new Set();
  }
};
