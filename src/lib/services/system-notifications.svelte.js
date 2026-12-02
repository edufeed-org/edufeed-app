/**
 * OS-level (browser Notification API) toasts for new DMs, inbox items and
 * messages in the channels and community chats the user is in.
 *
 * Foreground only: the Notification API needs a running tab, there is no
 * service-worker push behind this (see the web-push initiative for that).
 * Runs OUTSIDE component context in a $effect.root, started/stopped by the
 * root layout with the account lifecycle — like inbox-service and the wave
 * toasts. It reads the DM and inbox services' reactive getters and never
 * fetches anything itself.
 *
 * What it shows is deliberately minimal — a display name and what happened,
 * never message or event content: OS notification centers persist their
 * entries, which is the wrong place for a decrypted DM.
 *
 * Suppression rules live in the shared, unit-tested shouldToast() gate
 * (helpers/system-notifications.js); the Concord channel toasts use the same
 * gate and the same global opt-in (appSettings.systemNotificationsEnabled).
 */
import { untrack } from 'svelte';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { getProfileContent } from 'applesauce-core/helpers';
import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
import { appSettings } from '$lib/stores/app-settings.svelte.js';
import {
  getKnownDmConversations,
  isDmConversationUnread
} from '$lib/services/dm-service.svelte.js';
import {
  getNotifications,
  isNotificationUnread,
  getInboxPubkey
} from '$lib/services/inbox-service.svelte.js';
import { incomingConversations } from '$lib/groups/joined-unread.svelte.js';
import { groupHref } from '$lib/groups/groups.js';
import { metadataName } from '$lib/groups/unlinked-groups.js';
import { hexToNpub } from '$lib/helpers/pubkey.js';
import { runtimeConfig } from '$lib/stores/config.svelte.js';
import { loadUserProfile } from '$lib/loaders/profile.js';
import { getNotificationType } from '$lib/helpers/inbox.js';
import {
  shouldToast,
  notificationsSupported,
  surfaceForPath
} from '$lib/helpers/system-notifications.js';
import * as m from '$lib/paraglide/messages';

/** @type {(() => void) | undefined} */
let destroyRoot;
let myPubkey = '';
/** Service start in unix seconds — the cache-replay guard. */
let startTime = 0;
/**
 * Newest lastMessage / notification created_at already inspected, per
 * source. An emission only ever yields candidates newer than this, so a
 * re-emission of unchanged data (or the same item arriving via a second
 * relay) never re-toasts.
 */
let dmHighWater = 0;
let inboxHighWater = 0;
let channelHighWater = 0;
/** Notification tag → Date.now() of the last toast (throttle). */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- internal throttle bookkeeping, not reactive state
let lastToastAt = new Map();

/** How long a toast waits for a name it has to look up. */
const NAME_WAIT_MS = 3000;

/**
 * Hand over the person's (or community's) name: at once when the profile is
 * loaded, otherwise after asking the profile relays. Never a piece of the
 * key: without a profile it is "someone".
 * @param {string} pubkey
 * @param {(name: string) => void} use
 */
function withName(pubkey, use) {
  /** @param {any} profile */
  const nameOf = (profile) => profile?.display_name || profile?.name || '';
  let known = '';
  try {
    const event = eventStore.getReplaceable(0, pubkey);
    known = event ? nameOf(getProfileContent(event)) : '';
  } catch {
    known = '';
  }
  if (known) return use(known);
  let done = false;
  /** @param {string} name */
  const finish = (name) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    use(name || m.system_notif_someone());
  };
  const timer = setTimeout(() => finish(''), NAME_WAIT_MS);
  try {
    loadUserProfile(0, pubkey).subscribe({
      next: (profile) => finish(nameOf(profile)),
      error: () => finish(''),
      complete: () => finish('')
    });
  } catch {
    finish('');
  }
}

/**
 * Common gate for both sources. `surface` is the page the item lands on —
 * a visible tab already showing it gets the badge, not a toast.
 * A channel message has no such page test: it toasts whenever the window is
 * hidden or not focused, like the sound, and the dot is enough otherwise.
 * @param {{createdAt: number, tag: string, surface: 'dm' | 'inbox' | 'channel'}} args
 */
function gate({ createdAt, tag, surface }) {
  const now = Date.now();
  const fire = shouldToast({
    createdAt,
    enabled: appSettings.systemNotificationsEnabled,
    permissionGranted: Notification.permission === 'granted',
    tabVisible: document.visibilityState === 'visible',
    isActiveChannel:
      surface === 'channel'
        ? document.hasFocus()
        : surfaceForPath(window.location.pathname) === surface,
    marker: 0, // read state is checked per source before we get here
    startTime,
    lastToastAt: lastToastAt.get(tag) ?? 0,
    now
  });
  if (fire) lastToastAt.set(tag, now);
  return fire;
}

/**
 * @param {string} title @param {string} body @param {string} tag
 * @param {string} href resolved app path to open on click
 */
function show(title, body, tag, href) {
  // The app's own icon instead of the browser's; a deployment with its own
  // favicon shows that one.
  const own = runtimeConfig.favicon?.png32;
  const icon = own && own !== '/favicon-32x32.png' ? own : '/icon-192x192.png';
  const notification = new Notification(title, { body, tag, icon });
  notification.onclick = () => {
    window.focus();
    goto(href);
  };
}

/** @param {Array<{id: string, participants: string[], lastMessage: any}>} known */
function onDms(known) {
  const previous = dmHighWater;
  for (const conv of known) {
    const createdAt = conv.lastMessage?.created_at ?? 0;
    if (createdAt > dmHighWater) dmHighWater = createdAt;
  }
  const fresh = known
    .filter((conv) => {
      const last = conv.lastMessage;
      return last && last.created_at > previous && last.pubkey && last.pubkey !== myPubkey;
    })
    .sort((a, b) => a.lastMessage.created_at - b.lastMessage.created_at);
  for (const conv of fresh) {
    if (!isDmConversationUnread(conv.id, conv.lastMessage.created_at, conv.lastMessage.pubkey))
      continue;
    const tag = `dm-${conv.id}`;
    if (!gate({ createdAt: conv.lastMessage.created_at, tag, surface: 'dm' })) continue;
    const others = conv.participants.filter((p) => p !== myPubkey);
    const href =
      others.length === 1 ? resolve(`/c/messages?to=${others[0]}`) : resolve('/c/messages');
    withName(conv.lastMessage.pubkey, (name) => show(name, m.inbox_action_dm(), tag, href));
  }
}

/** @param {Array<{pointer?: {id: string, relay: string}, chat?: string, at: number}>} rows */
function onChannels(rows) {
  const previous = channelHighWater;
  for (const row of rows) if (row.at > channelHighWater) channelHighWater = row.at;
  for (const row of rows) {
    if (row.at <= previous) continue;
    const { pointer, chat } = row;
    const h = pointer?.id ?? chat ?? '';
    /** @type {any} */
    let message;
    try {
      message = eventStore
        .getTimeline({ kinds: [9], '#h': [h] })
        .find((/** @type {any} */ e) => e.created_at === row.at && e.pubkey !== myPubkey);
    } catch {
      message = undefined;
    }
    // A message that names me is an inbox item and gets that toast.
    if (message?.tags?.some((/** @type {string[]} */ t) => t[0] === 'p' && t[1] === myPubkey))
      continue;
    const tag = pointer ? `channel-${pointer.id}@${pointer.relay}` : `chat-${chat}`;
    if (!gate({ createdAt: row.at, tag, surface: 'channel' })) continue;
    /** @param {(body: string) => void} use the body names the sender when one is known */
    const withBody = (use) =>
      message
        ? withName(message.pubkey, (name) => use(m.system_notif_message_from({ name })))
        : use(pointer ? m.system_notif_channel_message() : m.system_notif_chat_message());
    if (pointer) {
      let name;
      try {
        name = metadataName(eventStore.getTimeline({ kinds: [39000], '#d': [pointer.id] })[0]);
      } catch {
        name = undefined;
      }
      const title = name ? `#${name}` : m.system_notif_channel_fallback();
      const href = resolve(/** @type {any} */ (groupHref(pointer)));
      withBody((body) => show(title, body, tag, href));
    } else if (chat) {
      const href = resolve(`/c/${hexToNpub(chat)}?view=chat`);
      withName(chat, (title) => withBody((body) => show(title, body, tag, href)));
    }
  }
}

/** @param {import('nostr-tools').NostrEvent} event */
function describeInboxEvent(event) {
  switch (getNotificationType(event, getInboxPubkey())) {
    case 'reaction':
      return m.system_notif_reaction();
    case 'comment':
      return m.system_notif_comment();
    case 'reply':
      return m.inbox_action_reply();
    case 'mention':
      return m.system_notif_mention();
    case 'channelReply':
      return m.system_notif_channel_reply();
    case 'wave':
      return m.inbox_action_wave();
    case 'rsvp':
      return m.system_notif_rsvp();
    case 'pollVote':
      return m.inbox_action_poll_vote();
    case 'groupAdded':
      return m.system_notif_group_added();
    case 'newFollower':
      return m.inbox_action_new_follower();
    case 'badgeAward':
      return m.inbox_action_badge_award();
    case 'formRequest':
      return m.system_notif_form_request();
    case 'formResponse':
      return m.system_notif_form_response();
    default:
      return m.system_notif_generic();
  }
}

/** @param {import('nostr-tools').NostrEvent[]} items */
function onInbox(items) {
  const previous = inboxHighWater;
  for (const event of items) {
    if (event.created_at > inboxHighWater) inboxHighWater = event.created_at;
  }
  const fresh = items.filter(
    (event) =>
      event.created_at > previous && event.pubkey !== myPubkey && isNotificationUnread(event)
  );
  if (fresh.length === 0) return;
  const newest = fresh.reduce((a, b) => (b.created_at > a.created_at ? b : a));
  // One collapsing tag for the whole inbox: a burst becomes a single toast
  // that the next one replaces, instead of a stack of OS entries.
  if (!gate({ createdAt: newest.created_at, tag: 'inbox', surface: 'inbox' })) return;
  const href = resolve('/c/inbox');
  if (fresh.length === 1) {
    withName(newest.pubkey, (name) => show(name, describeInboxEvent(newest), 'inbox', href));
  } else {
    show(m.inbox_bell_label(), m.system_notif_inbox_many({ count: fresh.length }), 'inbox', href);
  }
}

/**
 * Start watching for the account. Idempotent per start/stop cycle; the root
 * layout calls it on login and stopSystemNotifications() on logout.
 * @param {string} pubkey
 */
export function startSystemNotifications(pubkey) {
  stopSystemNotifications();
  if (!notificationsSupported()) return;
  myPubkey = pubkey;
  startTime = Math.floor(Date.now() / 1000);
  destroyRoot = $effect.root(() => {
    // The getters are the only reactive reads; everything the handlers touch
    // (settings, location, profiles) is untracked so a settings toggle or a
    // profile arriving never re-runs the scan — only new data does.
    $effect(() => {
      const known = getKnownDmConversations();
      untrack(() => onDms(known ?? []));
    });
    $effect(() => {
      const items = getNotifications();
      untrack(() => onInbox(items ?? []));
    });
    $effect(() => {
      const rows = incomingConversations();
      untrack(() => onChannels(rows));
    });
  });
}

export function stopSystemNotifications() {
  destroyRoot?.();
  destroyRoot = undefined;
  myPubkey = '';
  startTime = 0;
  dmHighWater = 0;
  inboxHighWater = 0;
  channelHighWater = 0;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- internal throttle bookkeeping, not reactive state
  lastToastAt = new Map();
}
