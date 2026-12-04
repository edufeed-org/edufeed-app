// Reactive wiring for the sidebar's "my groups" section.
//
// Three sources, all of them already built: the user's own kind-10009 list,
// the kind-10222s of every joined community (shared with the Concord side via
// helpers/joined-communikey-events.svelte.js), and the kind:39000 of each
// group (the same fetcher the community rail uses). The rule that combines
// them is pure and lives in unlinked-groups.js.
import { eventStore, pool } from '$lib/stores/nostr-infrastructure.svelte';
import { useActiveUser } from '$lib/stores/accounts.svelte';
import { getAllLookupRelays } from '$lib/helpers/relay-helper.js';
import { getWriteRelays } from '$lib/services/relay-service.svelte.js';
import { storeEvents } from 'applesauce-relay/operators';
import { TimelineModel } from 'applesauce-core/models';
import { GROUPS_LIST_KIND, getPublicGroups } from 'applesauce-common/helpers/groups';
import { useJoinedCommunikeyEvents } from '$lib/helpers/joined-communikey-events.svelte.js';
import { useChannelMetadata } from './channel-metadata.svelte.js';
import { linkedChannelKeys, unlinkedGroups } from './unlinked-groups.js';

/** @type {Record<string, number>} pubkey → when the relays were last asked for its kind 10009 */
let askedAt = {};
const ASK_AGAIN_MS = 30_000;

/**
 * Ask the relays for a user's kind-10009 groups list, once for every hook
 * instance: five surfaces mount this hook on one page, and each asked every
 * relay again (50 REQs per page load). The answer lands in the eventStore,
 * which every instance reads, so the request belongs to no single instance
 * and is not cancelled when one unmounts.
 * @param {string} me
 */
function askRelaysForGroupsList(me) {
  if (Date.now() - (askedAt[me] ?? 0) < ASK_AGAIN_MS) return;
  askedAt[me] = Date.now();
  const filter = { kinds: [GROUPS_LIST_KIND], authors: [me] };
  // The same two-step the joined-communities store uses, and for the same
  // reason: a kind-10009 is a USER-OWNED list, so it may live only on that
  // user's own write relays and nowhere in the app's set. Asking just the
  // fallback list made an unfound list look like an empty one.
  /** @type {string[]} */
  const relays = getAllLookupRelays();
  const ask = (/** @type {string[]} */ where) =>
    pool
      .group(where)
      .request(filter, { timeout: 8000 })
      .pipe(storeEvents(eventStore))
      .subscribe({ error: () => {} });

  ask(relays);
  // A mailbox lookup that fails must not take the first request with it.
  getWriteRelays(me)
    .then((writeRelays) => {
      const extra = (writeRelays || []).filter((r) => !relays.includes(r));
      if (extra.length > 0) ask(extra);
    })
    .catch(() => {});
}

export function _resetGroupsListAskForTesting() {
  askedAt = {};
}

/**
 * The public entries of the active user's kind-10009 groups list.
 *
 * `$state.raw` and a manual map rather than a `$derived` over the events:
 * applesauce's `getPublicGroups` memoises onto a Symbol on the event, and a
 * cache write from inside a `$derived` crashes the runtime (061c05c9).
 * @returns {() => Array<{id: string, relay: string}>}
 */
export function useMyGroups() {
  const getActiveUser = useActiveUser();
  /** @type {Array<{id: string, relay: string}>} */
  let groups = $state.raw([]);

  $effect(() => {
    const me = getActiveUser()?.pubkey;
    if (!me) {
      groups = [];
      return;
    }
    const filter = { kinds: [GROUPS_LIST_KIND], authors: [me] };
    askRelaysForGroupsList(me);
    // Accumulate nowhere and only WRITE the reactive state — the same rule
    // the channel-metadata hook follows, for the same reason.
    const modelSub = eventStore.model(TimelineModel, filter).subscribe((events) => {
      // Guard the event, not the RESULT. The timeline emits `[]` until the
      // list is found — and for anyone who has never saved a group it stays
      // empty forever — so this runs with `undefined` on the normal path.
      // `getPublicGroups` passes it to `getOrComputeCachedValue`, which calls
      // `Reflect.has(undefined, symbol)` and throws, so the `?? []` that used
      // to sit here could never be reached.
      const list = events?.[0];
      groups = list ? (getPublicGroups(/** @type {any} */ (list)) ?? []) : [];
    });
    return () => {
      modelSub.unsubscribe();
    };
  });

  return () => groups;
}

/**
 * The user's NIP-29 groups that no followed community shows as a channel —
 * the sidebar rows, mirroring what Concord already does for unlinked areas.
 *
 * NOT gated on the Concord flag: a NIP-29 group has nothing to do with
 * Concord, and inheriting that gate would leave every group looking unclaimed
 * (and therefore duplicated in the sidebar) wherever the flag is off.
 * @returns {() => import('./unlinked-groups.js').UnlinkedGroup[]}
 */
export function useUnlinkedGroups() {
  const getMyGroups = useMyGroups();
  // The user's OWN community counts too: an owner does not necessarily appear
  // in their own joined list, and without this their community's channels
  // duplicate into the sidebar as if nobody had claimed them.
  const getSelf = useActiveUser();
  const getCommunikeyEvents = useJoinedCommunikeyEvents(
    () => true,
    () => {
      const me = getSelf()?.pubkey;
      return me ? [me] : [];
    }
  );
  const getChannelMeta = useChannelMetadata(() => getMyGroups());

  return () =>
    unlinkedGroups({
      groups: getMyGroups(),
      linkedKeys: linkedChannelKeys(getCommunikeyEvents()),
      metadataByKey: getChannelMeta().byKey
    });
}
