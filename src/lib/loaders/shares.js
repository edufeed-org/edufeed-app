/**
 * Reposts (kind 6) and quotes (kind 1 with a `q` tag) of one note.
 */
import { from } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { getSeenRelays } from 'applesauce-core/helpers';
import { getReadRelays } from '$lib/services/relay-service.svelte.js';
import { fetchEvents } from '$lib/loaders/base.js';

/** @param {string} id */
export function sharesFilters(id) {
  return [
    { kinds: [6], '#e': [id] },
    { kinds: [1], '#q': [id] }
  ];
}

/**
 * One-shot: the relays the note was seen on plus its author's read relays
 * (where a repost is sent), cache first.
 * shortcut: one request per card, switch to a batched loader if feeds get slow.
 * @param {any} event
 * @param {string[]} [extraRelays]
 */
export function sharesLoader(event, extraRelays = []) {
  return from(getReadRelays(event.pubkey).catch(() => [])).pipe(
    switchMap((inbox) =>
      fetchEvents(
        [...new Set([...(getSeenRelays(event) ?? []), ...extraRelays, ...inbox])],
        sharesFilters(event.id),
        { cache: true }
      )
    )
  );
}
