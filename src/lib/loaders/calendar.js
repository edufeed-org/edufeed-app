/**
 * Calendar domain loaders for NIP-52 calendar events.
 * Includes timeline loaders and factory functions for custom filtering.
 */
import { from, merge, concat, EMPTY, defer, of } from 'rxjs';
import { mergeMap, filter, tap, switchMap, catchError } from 'rxjs/operators';
import { eventStore, pool } from '$lib/stores/nostr-infrastructure.svelte';
import { authenticateOnce } from '$lib/groups/relay-auth.js';
import { pointersByRelay } from '$lib/groups/channel-calendar.js';
import { addressLoader, timedPool, fetchEvents } from './base.js';
import { backwardPaginateRelay, resumeRequest } from './backward-paginate.js';
import { getCalendarRelays, getCalendarDateCoverage } from '$lib/helpers/relay-helper.js';
import { normalizeURL } from 'applesauce-core/helpers';
import { parseAddressPointerFromATag } from '$lib/helpers/nostrUtils.js';
import {
  isEventStartAfter,
  getEventStartTimestamp,
  getEventEndTimestamp
} from '$lib/helpers/calendar.js';
import {
  partitionRelaysByNip52Support,
  preWarmRelayCapabilitiesCache
} from '$lib/services/relay-capabilities.js';
import {
  getCuratedAuthors,
  applyCuratedFilter
} from '$lib/services/curated-authors-service.svelte.js';

let _prefetched = false;

/**
 * Warm the calendar relays' NIP-52 capabilities, so the calendar's date-range
 * loader can route without waiting for NIP-11. Safe to call multiple times —
 * only runs once. No events: the latest 40 by publish date are not the visible
 * month's (80 events / 137 kB on every visit, nothing shown from them).
 */
export function prefetchCalendarData() {
  if (_prefetched) return;
  const relays = getCalendarRelays();
  if (relays.length === 0) return;
  _prefetched = true;
  preWarmRelayCapabilitiesCache(relays);
}

/**
 * Global calendar events (kinds 31922, 31923): the latest 40, cache + calendar
 * relays into the EventStore. Relays are read at call time so runtime config
 * and user overrides apply.
 * @returns {import('rxjs').Observable<any>}
 */
export const calendarTimelineLoader = () =>
  fetchEvents(getCalendarRelays(), applyCuratedFilter({ kinds: [31922, 31923], limit: 40 }), {
    cache: true
  });

/**
 * Create a timeline loader for calendar events with custom relay filtering.
 * Note: Relay resolution is deferred to loader execution time to ensure
 * user override relays (kind 30002) are included even if they load asynchronously.
 * @param {string[]} customRelays - Array of relay URLs to query. If empty, uses default relays.
 * @param {{authors?: string[], [key: string]: any}} additionalFilters - Additional filter parameters (e.g., authors, limit)
 * @returns {Function} Timeline loader function that returns an Observable
 */
export const createRelayFilteredCalendarLoader = (customRelays = [], additionalFilters = {}) => {
  return () => {
    // Resolve relays at execution time, not creation time
    const relaysToUse = customRelays.length > 0 ? customRelays : getCalendarRelays();

    // Strip empty `authors` so the spread below doesn't leak `authors: []`
    // into the REQ filter (which the relay rejects as "no matches").
    const { authors: requestedAuthors, ...rest } = additionalFilters;
    const effectiveAuthors =
      requestedAuthors && requestedAuthors.length > 0
        ? requestedAuthors
        : getCuratedAuthors('calendar');

    /** @type {any} */
    const baseFilter = { kinds: [31922, 31923], ...rest };
    if (effectiveAuthors && effectiveAuthors.length > 0) {
      baseFilter.authors = effectiveAuthors;
    }

    // Route relays by NIP-52 capability: NIP-52 relays get a single-shot REQ;
    // standard relays use backward pagination so older `created_at` events
    // surface even when a bulk-dump saturates the first page.
    return from(partitionRelaysByNip52Support(relaysToUse)).pipe(
      switchMap(({ nip52Relays, standardRelays }) => {
        /** @type {import('rxjs').Observable<any>[]} */
        const streams = [];

        if (nip52Relays.length > 0) {
          streams.push(timedPool(nip52Relays, baseFilter).pipe(tap((e) => eventStore.add(e))));
        }

        for (const relay of standardRelays) {
          streams.push(
            backwardPaginateRelay(relay, baseFilter).pipe(tap((e) => eventStore.add(e)))
          );
        }

        return streams.length > 0 ? merge(...streams) : EMPTY;
      })
    );
  };
};

/**
 * @typedef {Object} DateRangeFilters
 * @property {number} rangeStart - Visible window start (Unix seconds)
 * @property {number} rangeEnd - Visible window end (Unix seconds)
 */

/**
 * Create a date-range aware calendar loader with full NIP-52 filter support.
 * Fetches every event that *overlaps* the window — events starting before it and
 * ending inside it are included, fixing the multi-day blind spot of a start-only query.
 *
 * Intelligently routes queries based on relay NIP-52 support:
 * - NIP-52 relays: server-side overlap via `#start_before` + `#end_after`
 *   (NIP-01 ANDs across keys, so this matches event.start < rangeEnd AND event.end > rangeStart)
 * - Standard relays: standard query + client-side overlap filtering
 *
 * @param {DateRangeFilters} dateRange - {rangeStart, rangeEnd}
 * @param {Object} [options] - Additional options
 * @param {string[]} [options.authors] - Filter by specific authors
 * @param {string[]} [options.relays] - Relay URLs to query. Empty/missing falls back to getCalendarRelays().
 * @returns {Function} Loader function that returns an Observable
 */
export function createDateRangeCalendarLoader(dateRange, options = {}) {
  const { rangeStart, rangeEnd } = dateRange;
  // Note: [] is truthy, so check .length to avoid bypassing curated authors when UI filter is empty
  const effectiveAuthors =
    options.authors && options.authors.length > 0 ? options.authors : getCuratedAuthors('calendar');

  return () => {
    // Resolve relays at execution time so user override relays (kind 30002) are included
    // even if they loaded asynchronously after the loader was created.
    const allRelays =
      options.relays && options.relays.length > 0 ? options.relays : getCalendarRelays();

    // Build base filter
    /** @type {any} */
    const baseFilter = {
      kinds: [31922, 31923]
    };
    if (effectiveAuthors && effectiveAuthors.length > 0) {
      baseFilter.authors = effectiveAuthors;
    }

    // Partition relays by actual NIP-52 support, then query appropriately
    return from(partitionRelaysByNip52Support(allRelays)).pipe(
      switchMap(({ nip52Relays, standardRelays }) => {
        /** @type {import('rxjs').Observable<import('nostr-tools').NostrEvent>[]} */
        const streams = [];

        // A date relay the deployment vouches for (CALENDAR_DATE_RELAYS) holds
        // every event of the deployment's calendar relays: those are not
        // walked, unless it fails. Relays it does not cover still are.
        const { dateRelays, covered } = getCalendarDateCoverage();
        const vouched = new Set(dateRelays.map(normalizeURL));
        const coveredSet = new Set(covered.map(normalizeURL));
        const trusted = nip52Relays.some((r) => vouched.has(normalizeURL(r)));
        const skipped = trusted
          ? standardRelays.filter((r) => coveredSet.has(normalizeURL(r)))
          : [];
        const walked = standardRelays.filter((r) => !skipped.includes(r));
        let dateRelayFailed = false;

        /** @param {string} relay */
        const walk = (relay) =>
          backwardPaginateRelay(relay, baseFilter).pipe(
            filter((event) => {
              const eventStart = getEventStartTimestamp(event);
              const eventEnd = getEventEndTimestamp(event) || eventStart;
              // Overlap: event.start <= rangeEnd AND event.end >= rangeStart
              return eventStart <= rangeEnd && eventEnd >= rangeStart;
            }),
            tap((e) => eventStore.add(e))
          );

        // NIP-52 relays: server-side overlap filter
        // Events without an `end` tag are treated as point-in-time (end == start);
        // khatru's calendar index indexes these under both start and end, so `#end_after`
        // still matches them.
        if (nip52Relays.length > 0) {
          /** @type {any} */
          const nip52Filter = {
            ...baseFilter,
            '#start_before': [String(rangeEnd)],
            '#end_after': [String(rangeStart)]
          };

          // Resumed per relay: a later visit asks only for what was published since.
          const dateLeg = merge(
            ...nip52Relays.map((relay) =>
              resumeRequest(relay, nip52Filter, baseFilter, {
                onError: () => {
                  if (vouched.has(normalizeURL(relay))) dateRelayFailed = true;
                }
              }).pipe(tap((e) => eventStore.add(e)))
            )
          );
          const fallback = defer(() => (dateRelayFailed ? merge(...skipped.map(walk)) : EMPTY));
          streams.push(concat(dateLeg, fallback));
        }

        // Standard relays: backward-paginate per relay so older events surface
        // even when a newer bulk-dump saturates the first page. Client-side
        // overlap filter still narrows to the visible window.
        for (const relay of walked) streams.push(walk(relay));

        // Merge all streams - EventStore handles deduplication by event ID
        return streams.length > 0 ? merge(...streams) : EMPTY;
      })
    );
  };
}

/**
 * Create a paginated calendar loader that loads events by start time.
 * Intelligently routes queries based on relay NIP-52 support:
 * - NIP-52 relays: Use #start_after filter for server-side filtering
 * - Standard relays: Use higher limit + client-side filtering by start tag
 *
 * Uses timedPool wrapper which adds a timeout to pool.request().
 *
 * @param {number} afterStartTimestamp - Load events with start > this timestamp (Unix seconds)
 * @param {Object} [options] - Additional options
 * @param {number} [options.limit=20] - Max events to return per relay type
 * @returns {Function} Loader function that returns an Observable
 */
export function createPaginatedCalendarLoader(afterStartTimestamp, options = {}) {
  const { limit = 20 } = options;

  return () => {
    const allRelays = getCalendarRelays();

    // First partition relays by NIP-52 support, then query
    return from(partitionRelaysByNip52Support(allRelays)).pipe(
      switchMap(({ nip52Relays, standardRelays }) => {
        /** @type {import('rxjs').Observable<import('nostr-tools').NostrEvent>[]} */
        const streams = [];

        const curatedAuthorsList = getCuratedAuthors('calendar');

        // NIP-52 relays: server-side start filtering via #start_after
        if (nip52Relays.length > 0) {
          /** @type {any} */
          const nip52Filter = {
            kinds: [31922, 31923],
            '#start_after': [String(afterStartTimestamp)],
            limit
          };
          if (curatedAuthorsList) nip52Filter.authors = curatedAuthorsList;
          streams.push(timedPool(nip52Relays, nip52Filter).pipe(tap((e) => eventStore.add(e))));
        }

        // Standard relays: client-side start filtering
        // These relays don't understand #start_after, so we over-fetch and filter client-side
        if (standardRelays.length > 0) {
          /** @type {any} */
          const standardFilter = {
            kinds: [31922, 31923],
            limit: limit * 3 // Over-fetch since we filter client-side
          };
          if (curatedAuthorsList) standardFilter.authors = curatedAuthorsList;
          streams.push(
            timedPool(standardRelays, standardFilter).pipe(
              filter((event) => isEventStartAfter(event, afterStartTimestamp)),
              tap((e) => eventStore.add(e))
            )
          );
        }

        return streams.length > 0 ? merge(...streams) : EMPTY;
      })
    );
  };
}

/**
 * Calendar definitions (kind 31924) of everyone — use userCalendarLoader for
 * one user's calendars. One-shot, cache + calendar relays.
 * @returns {import('rxjs').Observable<any>}
 */
export const calendarLoader = () =>
  fetchEvents(getCalendarRelays(), { kinds: [31924], limit: 100 }, { cache: true });

/**
 * One user's calendar definitions (kind 31924), filtered by author at the relay.
 * @param {string} userPubkey - The pubkey of the user whose calendars to load
 * @returns {import('rxjs').Observable<any>}
 */
export const userCalendarLoader = (userPubkey) =>
  fetchEvents(
    getCalendarRelays(),
    { kinds: [31924], authors: [userPubkey], limit: 100 },
    { cache: true }
  );

/**
 * A community's calendar events (h-tagged kinds 31922/31923). One-shot.
 * @param {string} communityPubkey - The pubkey of the community
 * @returns {import('rxjs').Observable<any>}
 */
export const communityCalendarTimelineLoader = (communityPubkey) =>
  fetchEvents(
    getCalendarRelays(),
    applyCuratedFilter({ kinds: [31922, 31923], '#h': [communityPubkey], limit: 250 }),
    { cache: true }
  );

/**
 * Factory: the community's CHANNEL calendars (communikey-groups.md, "Channel
 * calendars"). Channel meetings are kind-31923 events h-tagged with a channel
 * id and stored only on that channel's group relay, so they are read there.
 *
 * ONE REQ PER CHANNEL, not one per relay: pyramid closes a whole REQ
 * (auth-required / restricted) when ANY `#h` in it names a private group the
 * reader is not a member of — a combined REQ would hide the public channels'
 * meetings too. Each per-channel read also carries the h-tagged kind-5
 * (author) and kind-9005 (moderator) deletions, and swallows its own CLOSED so
 * one refused channel cannot tear down the merge.
 *
 * With a signer, each relay is NIP-42-authenticated once before its channels
 * are read; a refused or missing auth still reads what the relay serves
 * anonymously. Plain `fetchEvents` without the IDB cache; the cache's write
 * filter never persists channel meetings.
 *
 * @param {Array<{id: string, relay: string}>} groupPointers
 * @param {{signer?: any}} [opts]
 * @returns {import('rxjs').Observable<any>}
 */
export const channelCalendarsLoader = (groupPointers, { signer } = {}) => {
  const groups = pointersByRelay(groupPointers);
  return merge(
    ...groups.map(({ relay, ids }) =>
      defer(() => (signer ? from(authenticateOnce(pool.relay(relay), signer)) : of(null))).pipe(
        catchError(() => of(null)),
        switchMap(() =>
          merge(
            ...ids.map((id) =>
              fetchEvents([relay], { kinds: [31923, 5, 9005], '#h': [id], limit: 250 }).pipe(
                catchError(() => EMPTY)
              )
            )
          )
        )
      )
    )
  );
};

/**
 * Factory: Create a loader for events referenced by a calendar
 * Uses addressLoader to fetch specific addressable events by their coordinates
 * @param {any} calendar - The raw calendar Event object (kind 31924)
 * @returns {Function} Loader function that returns an Observable
 */
export const calendarEventReferencesLoader = (calendar) => {
  // Parse 'a' tag coordinates into LoadableAddressPointer objects
  // Format: "kind:pubkey:d-tag" -> { kind, pubkey, identifier }
  // Using local parseAddressPointerFromATag to correctly handle d-tags with colons (like URLs)
  const pointers = calendar.tags
    .filter((/** @type {any[]} */ tag) => tag[0] === 'a')
    .map((/** @type {any[]} */ tag) => {
      const pointer = parseAddressPointerFromATag(tag);
      return pointer;
    })
    .filter((/** @type {any} */ pointer) => pointer !== null); // Filter out invalid pointers

  if (pointers.length === 0) {
    console.warn('📅 calendarEventReferencesLoader: No event coordinates found in calendar');
  }

  // Iterate over pointers and call addressLoader for each one
  // addressLoader has built-in batching, so these will be efficiently batched
  return () =>
    from(pointers).pipe(
      mergeMap((/** @type {any} */ pointer) => {
        return addressLoader(pointer);
      })
    );
};
