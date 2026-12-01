/**
 * What a hidden tab can still tell you: a sound for every new message
 * (direct messages, channels, community chats) and the unread count in the
 * tab title. Neither needs a browser permission, unlike the OS toasts in
 * system-notifications.svelte.js.
 *
 * Runs in a $effect.root, started/stopped by the root layout with the
 * account. Reads the DM, inbox and channel-unread getters and fetches
 * nothing. A muted channel or chat is not in the unread list, so it is
 * silent and uncounted.
 */
import { untrack } from 'svelte';
import { appSettings } from '$lib/stores/app-settings.svelte.js';
import {
  getKnownDmConversations,
  isDmConversationUnread,
  getUnreadDmCount
} from '$lib/services/dm-service.svelte.js';
import { getUnreadCount } from '$lib/services/inbox-service.svelte.js';
import { unreadConversations } from '$lib/groups/joined-unread.svelte.js';
import { shouldPlaySound, titleWithCount } from '$lib/helpers/system-notifications.js';
import { playNotificationSound, primeNotificationSound } from '$lib/helpers/notification-sound.js';

/** @type {(() => void) | undefined} */
let destroyRoot;
/** Service start in unix seconds: history loaded after login makes no sound. */
let startTime = 0;
/** Newest incoming message already heard (unix seconds). */
let highWater = 0;
/** Date.now() of the last sound. */
let lastSoundAt = 0;
let count = 0;

function applyTitle() {
  const wanted = titleWithCount(document.title, count);
  if (document.title !== wanted) document.title = wanted;
}

/** @param {number} newest created_at of the newest unread incoming message */
function onNewest(newest) {
  if (newest <= highWater) return;
  highWater = newest;
  const now = Date.now();
  const play = shouldPlaySound({
    enabled: appSettings.notificationSoundEnabled,
    away: document.visibilityState === 'hidden' || !document.hasFocus(),
    createdAt: newest,
    startTime,
    lastAt: lastSoundAt,
    now
  });
  if (!play) return;
  lastSoundAt = now;
  playNotificationSound();
}

/** @param {string} pubkey */
export function startNotificationSound(pubkey) {
  stopNotificationSound();
  if (typeof document === 'undefined') return;
  startTime = Math.floor(Date.now() / 1000);
  destroyRoot = $effect.root(() => {
    $effect(() => {
      let newest = 0;
      for (const conv of getKnownDmConversations() ?? []) {
        const last = conv.lastMessage;
        if (!last?.pubkey || last.pubkey === pubkey) continue;
        if (isDmConversationUnread(conv.id, last.created_at, last.pubkey))
          newest = Math.max(newest, last.created_at);
      }
      for (const row of unreadConversations()) newest = Math.max(newest, row.at);
      untrack(() => onNewest(newest));
    });
    $effect(() => {
      count = getUnreadCount() + getUnreadDmCount() + unreadConversations().length;
      applyTitle();
    });
    // Every route sets its own <title>; put the count back in front of it.
    // Browsers keep audio blocked until the page had a click or key press;
    // unblock it on the first one, before the tab goes to the background.
    const gestures = ['pointerdown', 'keydown'];
    const prime = () => {
      primeNotificationSound();
      for (const type of gestures) window.removeEventListener(type, prime);
    };
    for (const type of gestures) window.addEventListener(type, prime);
    const observer = new MutationObserver(applyTitle);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      for (const type of gestures) window.removeEventListener(type, prime);
    };
  });
}

export function stopNotificationSound() {
  destroyRoot?.();
  destroyRoot = undefined;
  startTime = 0;
  highWater = 0;
  lastSoundAt = 0;
  count = 0;
  if (typeof document !== 'undefined') applyTitle();
}
