// Unread state for the channels and community chats the user is in, wherever
// they are in the app.
//
// host-unread.svelte.js answers the same question for ONE host while its
// sidebar is on screen. This runs with the account (root layout), so a new
// message in a channel lights a dot on its row and on the community's rail
// icon while the user reads something else. Same rules, same pure functions
// (channel-unread.js), same read markers (unread-markers.svelte.js).
//
// What is watched:
//  - NIP-29 channels on the user's kind-10009 list, one stream per relay;
//  - the public chat (kind 9, `h` = community pubkey) of every joined
//    Communikey community, one stream for all of them.
//
// A dot is only ever drawn from a message that is in the store, so there is
// no "known" state here: an unanswered relay simply draws nothing.
import { untrack } from 'svelte';
import { TimelineModel } from 'applesauce-core/models';
import { eventStore, pool } from '$lib/stores/nostr-infrastructure.svelte';
import { manager } from '$lib/stores/accounts.svelte';
import { openLive } from '$lib/services/live-subscription.js';
import { getAppRelaysForCategory } from '$lib/services/app-relay-service.svelte.js';
import { runtimeConfig } from '$lib/stores/config.svelte.js';
import { getGroupsRelays } from '$lib/helpers/relay-helper.js';
import { useJoinedCommunitiesList } from '$lib/stores/joined-communities-list.svelte.js';
import { foldChannelSummary, summaryFlags } from '$lib/concord/notification-helpers.js';
import { unique } from '$lib/helpers/unique.js';
import { useMyGroups } from './unlinked-groups.svelte.js';
import { channelKey, flatChannelKey } from './community-pointer.js';
import { parseMembershipPointer } from './community-membership.js';
import { flatGroupsRelay } from './community-endpoint.js';
import { authenticateOnce } from './relay-auth.js';
import { readUnreadMarkers, writeUnreadMarkers } from './unread-markers.svelte.js';
import { foldHostSummaries, unreadWindowSince, markRead } from './channel-unread.js';

/** @typedef {{id: string, relay: string}} Pointer */
/** @typedef {import('$lib/concord/notification-helpers.js').ChannelSummary} ChannelSummary */

const MESSAGE = 9;
const GROUP_MEMBERS = 39002;
const MUTED_PREFIX = 'groups-muted:';
/** @param {string} pubkey community */
const chatKey = (pubkey) => `chat:${pubkey}`;

let me = $state('');
/** flatChannelKey → summary */
let channelSummaries = $state.raw(/** @type {Record<string, ChannelSummary>} */ ({}));
/** chatKey → summary */
let chatSummaries = $state.raw(/** @type {Record<string, ChannelSummary>} */ ({}));
let mutedVersion = $state(0);
/** @type {(() => void) | undefined} */
let destroyRoot;

/** @param {any} value */
const toStore = (value) => {
  if (value && typeof value === 'object') eventStore.add(value);
};

/**
 * One stream for one groups relay. Pyramid serves closed channels only to an
 * authenticated connection, and refuses a whole request that names one, the
 * open channels beside it included. So on the deployment's own groups relays
 * and on relays that list this account as a member, the stream is opened
 * again once the active signer has authenticated (same two steps as the
 * inbox's groups leg). Other hosts are read anonymously: the app does not
 * identify the user to them unasked.
 * @param {string} relay
 * @param {import('nostr-tools').Filter} filter
 * @param {string[]} memberRelays flat relays that list this account as a member
 * @returns {() => void} stop
 */
function openChannelStream(relay, filter, memberRelays) {
  let stop = openLive([relay], [filter], toStore);
  let stopped = false;
  const signer = manager.active?.signer;
  const ours = [...getGroupsRelays().map(flatGroupsRelay), ...memberRelays].includes(
    flatGroupsRelay(relay)
  );
  if (signer && ours) {
    const auth = () => authenticateOnce(pool.relay(relay), /** @type {any} */ (signer));
    auth()
      .catch(() => null)
      .then((result) => {
        if (stopped || !result?.ok) return;
        stop();
        stop = openLive([relay], [filter], toStore, { beforeReopen: auth });
      });
  }
  return () => {
    stopped = true;
    stop();
  };
}

/**
 * Start with the account (root layout); stopJoinedUnread() on logout.
 * @param {string} pubkey
 */
export function startJoinedUnread(pubkey) {
  stopJoinedUnread();
  me = pubkey;
  destroyRoot = $effect.root(() => {
    const getGroups = useMyGroups();
    const getCommunities = useJoinedCommunitiesList();

    const communitiesKey = $derived([...(getCommunities() ?? [])].sort().join('\n'));
    // Channels a groups relay lists this account as a member of. The kind
    // 10009 list alone misses most of them: a community's own channels come
    // with the community and nobody adds them to the list. Asked on the
    // deployment's groups relays, on the relays of the listed channels and on
    // the relays the joined communities keep their members on, each relay once
    // per start; a channel joined later goes onto the list.
    let rosterGroups = $state.raw(/** @type {Pointer[]} */ ([]));
    let communityEvents = $state.raw(/** @type {any[]} */ ([]));
    $effect(() => {
      const authors = communitiesKey ? communitiesKey.split('\n') : [];
      communityEvents = [];
      if (!authors.length) return;
      const sub = eventStore
        .model(TimelineModel, { kinds: [10222], authors })
        .subscribe((events) => {
          communityEvents = events ?? [];
        });
      // The definitions are not in the store on every page.
      const relays = getAppRelaysForCategory('communikey');
      const fetch = relays.length
        ? pool
            .request(relays, { kinds: [10222], authors })
            .subscribe({ next: toStore, error: () => {} })
        : undefined;
      return () => {
        sub.unsubscribe();
        fetch?.unsubscribe();
      };
    });
    const rosterRelaysKey = $derived(
      unique(
        [
          ...getGroupsRelays(),
          ...(getGroups() ?? []).map((g) => g.relay),
          ...communityEvents.map((event) => parseMembershipPointer(event)?.relay)
        ]
          .filter((relay) => typeof relay === 'string' && relay)
          .map((relay) => flatGroupsRelay(/** @type {string} */ (relay)))
      )
        .sort()
        .join('\n')
    );
    let alive = true;
    /** @type {string[]} */
    const rosterAsked = [];
    /** @type {Array<import('rxjs').Subscription>} */
    const rosterSubs = [];
    $effect(() => {
      const signer = manager.active?.signer;
      for (const relay of rosterRelaysKey ? rosterRelaysKey.split('\n') : []) {
        if (rosterAsked.includes(relay)) continue;
        rosterAsked.push(relay);
        // Closed channels' member lists are served to authenticated connections only.
        const ready = signer
          ? authenticateOnce(pool.relay(relay), /** @type {any} */ (signer)).catch(() => null)
          : Promise.resolve(null);
        ready.then(() => {
          if (!alive) return;
          /** @type {Pointer[]} */
          const found = [];
          rosterSubs.push(
            pool.request([relay], { kinds: [GROUP_MEMBERS], '#p': [pubkey] }).subscribe({
              next: (/** @type {any} */ event) => {
                const id = event?.tags?.find((/** @type {string[]} */ t) => t[0] === 'd')?.[1];
                if (id) found.push({ id, relay });
              },
              error: () => {},
              complete: () => {
                if (alive && found.length)
                  rosterGroups = [...untrack(() => rosterGroups), ...found];
              }
            })
          );
        });
      }
    });
    // Nothing tracked: runs once, its teardown ends the lookups with the root.
    $effect(() => () => {
      alive = false;
      for (const sub of rosterSubs) sub.unsubscribe();
    });
    // A watched channel's metadata goes to the store, once per channel: its
    // `parent` tag is how a community's rail icon claims the channel's dot,
    // and its name is what the OS toast shows the moment a message arrives.
    /** @type {string[]} */
    const metadataAsked = [];
    $effect(() => {
      /** @type {Record<string, string[]>} */
      const byRelay = {};
      for (const pointer of watched()) {
        const key = flatChannelKey(pointer);
        if (!key || metadataAsked.includes(key)) continue;
        metadataAsked.push(key);
        (byRelay[pointer.relay] ??= []).push(pointer.id);
      }
      for (const [relay, ids] of Object.entries(byRelay))
        pool
          .request([relay], { kinds: [39000], '#d': ids })
          .subscribe({ next: toStore, error: () => {} });
    });
    const watched = () => {
      const listed = getGroups() ?? [];
      const seen = listed.map(flatChannelKey);
      return [...listed, ...rosterGroups.filter((g) => !seen.includes(flatChannelKey(g)))];
    };

    // Compared by value: both lists are rebuilt on every store emission, and a
    // fresh array with the same content must not reopen a stream.
    const groupsKey = $derived(
      watched()
        .map((g) => channelKey(g))
        .filter(Boolean)
        .sort()
        .join('\n')
    );

    // A member list that arrives later reopens the streams, now logged in.
    const memberRelaysKey = $derived(
      unique(rosterGroups.map((g) => flatGroupsRelay(g.relay)))
        .sort()
        .join('\n')
    );

    $effect(() => {
      void groupsKey;
      const memberRelays = memberRelaysKey ? memberRelaysKey.split('\n') : [];
      channelSummaries = {};
      /** @type {Map<string, Pointer[]>} */
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local grouping, not state
      const byRelay = new Map();
      for (const group of untrack(watched)) {
        if (!channelKey(group)) continue;
        const list = byRelay.get(group.relay);
        if (list) list.push(group);
        else byRelay.set(group.relay, [group]);
      }
      if (byRelay.size === 0) return;

      /** @type {Array<() => void>} */
      const stops = [];
      // Debounced: the list streams in from several relays at login.
      const timer = setTimeout(() => {
        const markers = untrack(() => readUnreadMarkers(pubkey));
        const now = Math.floor(Date.now() / 1000);
        for (const [relay, pointers] of byRelay) {
          const keys = /** @type {string[]} */ (pointers.map(flatChannelKey));
          const filter = {
            kinds: [MESSAGE],
            '#h': unique(pointers.map((p) => p.id)),
            since: unreadWindowSince(markers, keys, now)
          };
          stops.push(openChannelStream(relay, filter, memberRelays));
          const flat = flatGroupsRelay(relay);
          const sub = eventStore.model(TimelineModel, filter).subscribe((events) => {
            // Replace this relay's channels as a whole, keep the others'.
            const rest = Object.fromEntries(
              Object.entries(untrack(() => channelSummaries)).filter(([k]) => !keys.includes(k))
            );
            channelSummaries = { ...rest, ...foldHostSummaries(events ?? [], pubkey, flat) };
          });
          stops.push(() => sub.unsubscribe());
        }
      }, 300);

      return () => {
        clearTimeout(timer);
        for (const stop of stops) stop();
      };
    });

    $effect(() => {
      const key = communitiesKey;
      chatSummaries = {};
      if (!key) return;
      const communities = key.split('\n');
      const relays = unique([
        ...getAppRelaysForCategory('communikey'),
        ...(runtimeConfig.fallbackRelays || [])
      ]);
      if (relays.length === 0) return;
      const markers = untrack(() => readUnreadMarkers(pubkey));
      const filter = {
        kinds: [MESSAGE],
        '#h': communities,
        since: unreadWindowSince(markers, communities.map(chatKey), Math.floor(Date.now() / 1000))
      };
      const stop = openLive(relays, [filter], toStore);
      const sub = eventStore.model(TimelineModel, filter).subscribe((events) => {
        /** @type {Record<string, any[]>} */
        const byCommunity = {};
        for (const event of events ?? []) {
          const h = event.tags?.find((/** @type {string[]} */ t) => t[0] === 'h')?.[1];
          if (h) (byCommunity[chatKey(h)] ??= []).push(event);
        }
        chatSummaries = Object.fromEntries(
          Object.entries(byCommunity).map(([k, list]) => [k, foldChannelSummary(list, pubkey)])
        );
      });
      return () => {
        stop();
        sub.unsubscribe();
      };
    });
  });
}

export function stopJoinedUnread() {
  destroyRoot?.();
  destroyRoot = undefined;
  me = '';
  channelSummaries = {};
  chatSummaries = {};
}

/** @returns {Set<string>} muted flatChannelKeys of the active account */
function mutedKeys() {
  void mutedVersion;
  if (!me || typeof localStorage === 'undefined') return new Set();
  try {
    const parsed = JSON.parse(localStorage.getItem(MUTED_PREFIX + me) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((k) => typeof k === 'string') : []);
  } catch {
    return new Set();
  }
}

/** @param {Pointer | null | undefined} pointer */
export function isChannelMuted(pointer) {
  const key = pointer ? flatChannelKey(pointer) : null;
  return Boolean(key) && mutedKeys().has(/** @type {string} */ (key));
}

/**
 * Muted = no unread dot for this channel on this device. Mentions still reach
 * the inbox: someone asking for you is not channel noise.
 * @param {Pointer} pointer
 * @param {boolean} muted
 */
export function setChannelMuted(pointer, muted) {
  setMuted(flatChannelKey(pointer), muted);
}

/** @param {string | null | undefined} communityPubkey */
export function isChatMuted(communityPubkey) {
  return (
    Boolean(communityPubkey) && mutedKeys().has(chatKey(/** @type {string} */ (communityPubkey)))
  );
}

/**
 * A community's chat, muted like a channel: no dot, no sound, on this device.
 * @param {string} communityPubkey
 * @param {boolean} muted
 */
export function setChatMuted(communityPubkey, muted) {
  setMuted(chatKey(communityPubkey), muted);
}

/** @param {string | null} key @param {boolean} muted */
function setMuted(key, muted) {
  if (!key || !me || typeof localStorage === 'undefined') return;
  const keys = mutedKeys();
  if (muted) keys.add(key);
  else keys.delete(key);
  try {
    localStorage.setItem(MUTED_PREFIX + me, JSON.stringify([...keys]));
  } catch {
    /* quota: the choice holds until reload */
  }
  mutedVersion++;
}

/**
 * The marker of a channel: the host sidebar (host-unread) stamps under the
 * address it was opened with, this store under the flat one. Either counts.
 * @param {Record<string, number>} markers
 * @param {Pointer} pointer
 * @param {string} key flatChannelKey
 */
function markerOf(markers, pointer, key) {
  return Math.max(markers[key] ?? 0, markers[channelKey(pointer) ?? ''] ?? 0);
}

/** @param {Pointer | null | undefined} pointer */
export function channelUnread(pointer) {
  const key = pointer ? flatChannelKey(pointer) : null;
  if (!key || !me || mutedKeys().has(key)) return false;
  const markers = readUnreadMarkers(me);
  return summaryFlags(
    channelSummaries[key],
    markerOf(markers, /** @type {Pointer} */ (pointer), key)
  ).unread;
}

/**
 * Group ids with unread messages, for a community's rollup (a channel is
 * matched to its community by id, as the mention pill does).
 * @returns {Set<string>}
 */
export function unreadGroupIds() {
  /** @type {Set<string>} */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a fresh value per read
  const ids = new Set();
  if (!me) return ids;
  const markers = readUnreadMarkers(me);
  const muted = mutedKeys();
  for (const [key, summary] of Object.entries(channelSummaries)) {
    if (muted.has(key)) continue;
    const at = key.lastIndexOf('@');
    const pointer = { id: key.slice(0, at), relay: key.slice(at + 1) };
    if (summaryFlags(summary, markerOf(markers, pointer, key)).unread) ids.add(pointer.id);
  }
  return ids;
}

/**
 * Everything unread, newest first, for the inbox overview: channels by
 * pointer (flat relay), community chats by community pubkey.
 * @returns {Array<{pointer?: Pointer, chat?: string, at: number}>}
 */
export function unreadConversations() {
  if (!me) return [];
  const markers = readUnreadMarkers(me);
  const muted = mutedKeys();
  /** @type {Array<{pointer?: Pointer, chat?: string, at: number}>} */
  const rows = [];
  for (const [key, summary] of Object.entries(channelSummaries)) {
    if (muted.has(key)) continue;
    const at = key.lastIndexOf('@');
    const pointer = { id: key.slice(0, at), relay: key.slice(at + 1) };
    if (summaryFlags(summary, markerOf(markers, pointer, key)).unread)
      rows.push({ pointer, at: summary.latestFromOthers });
  }
  for (const [key, summary] of Object.entries(chatSummaries)) {
    if (muted.has(key)) continue;
    if (summaryFlags(summary, markers[key] ?? 0).unread)
      rows.push({ chat: key.slice('chat:'.length), at: summary.latestFromOthers });
  }
  return rows.sort((a, b) => b.at - a.at);
}

/**
 * When the newest message from someone else arrived, across every watched
 * channel and chat that is not muted, read or not. The new-message sound
 * goes by this: a channel that is open in a background window marks itself
 * read at once, and must still be heard.
 * @returns {number} unix seconds, 0 when there is none
 */
export function latestIncomingAt() {
  return Math.max(0, ...incomingConversations().map((row) => row.at));
}

/**
 * Every watched channel and chat that is not muted and has a message from
 * someone else, read or not, with when the newest one arrived. The OS toasts
 * go by this, for the same reason as the sound.
 * @returns {Array<{pointer?: Pointer, chat?: string, at: number}>}
 */
export function incomingConversations() {
  if (!me) return [];
  const muted = mutedKeys();
  /** @type {Array<{pointer?: Pointer, chat?: string, at: number}>} */
  const rows = [];
  for (const [key, summary] of Object.entries(channelSummaries)) {
    if (muted.has(key) || !summary.latestFromOthers) continue;
    const at = key.lastIndexOf('@');
    rows.push({
      pointer: { id: key.slice(0, at), relay: key.slice(at + 1) },
      at: summary.latestFromOthers
    });
  }
  for (const [key, summary] of Object.entries(chatSummaries)) {
    if (muted.has(key) || !summary.latestFromOthers) continue;
    rows.push({ chat: key.slice('chat:'.length), at: summary.latestFromOthers });
  }
  return rows;
}

/** @param {string | null | undefined} communityPubkey */
export function chatUnread(communityPubkey) {
  if (!communityPubkey || !me) return false;
  const key = chatKey(communityPubkey);
  if (mutedKeys().has(key)) return false;
  return summaryFlags(chatSummaries[key], readUnreadMarkers(me)[key] ?? 0).unread;
}

/**
 * Read marker of a channel (0 = never read), for the "new messages" line.
 * @param {Pointer | null | undefined} pointer
 */
export function channelReadAt(pointer) {
  const key = pointer ? flatChannelKey(pointer) : null;
  if (!key || !me) return 0;
  return markerOf(readUnreadMarkers(me), /** @type {Pointer} */ (pointer), key);
}

/** @param {string | null | undefined} communityPubkey */
export function chatReadAt(communityPubkey) {
  if (!communityPubkey || !me) return 0;
  return readUnreadMarkers(me)[chatKey(communityPubkey)] ?? 0;
}

/** @param {Pointer | null | undefined} pointer */
export function markChannelRead(pointer) {
  const key = pointer ? flatChannelKey(pointer) : null;
  if (!key || !me) return;
  const markers = readUnreadMarkers(me);
  const next = markRead(markers, channelSummaries, key);
  if (next !== markers) writeUnreadMarkers(me, next);
}

/** @param {string | null | undefined} communityPubkey */
export function markChatRead(communityPubkey) {
  if (!communityPubkey || !me) return;
  const markers = readUnreadMarkers(me);
  const next = markRead(markers, chatSummaries, chatKey(communityPubkey));
  if (next !== markers) writeUnreadMarkers(me, next);
}

/**
 * The conversation on screen is read as its messages arrive — not while the
 * tab is hidden (nobody saw them), and once more on the way back to the tab.
 * Call during component init.
 * @param {() => ({pointer: Pointer | null | undefined} | {chat: string | null | undefined} | null)} getTarget
 */
export function useMarkJoinedRead(getTarget) {
  const stamp = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const target = getTarget();
    if (!target) return;
    if ('chat' in target) markChatRead(target.chat);
    else markChannelRead(target.pointer);
  };

  // Reads named here, body untracked: writing a marker must not re-trigger
  // the effect that wrote it.
  $effect(() => {
    void getTarget();
    void channelSummaries;
    void chatSummaries;
    untrack(stamp);
  });

  $effect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => {
      if (document.visibilityState === 'visible') untrack(stamp);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  });
}
