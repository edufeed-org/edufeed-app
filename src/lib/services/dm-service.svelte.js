/**
 * DM Service - Manages NIP-17 encrypted direct messages.
 *
 * Thin wrapper around applesauce models/helpers:
 * - Subscribes to kind 1059 gift wraps on user's DM relays
 * - Batch-unlocks gift wraps with user's signer
 * - Tracks per-conversation read state in localStorage
 * - Provides reactive getters for UI components
 *
 * Components subscribe to applesauce/local models directly (DmConversationsModel,
 * WrappedMessagesGroup) for conversation data — this service only handles
 * the plumbing that models can't: relay subscriptions, unlock flow, read state.
 */
import { mapEventsToStore } from 'applesauce-core/observable';
import { filter, firstValueFrom, take } from 'rxjs';
import { GiftWrapsModel } from 'applesauce-common/models';
import { DmConversationsModel, DmRumorsModel } from '$lib/models/wrapped-dm.js';
import { isDmMessageRumor } from '$lib/helpers/dm-rumors.js';
import { unlockGiftWrap, isGiftWrapUnlocked } from 'applesauce-common/helpers/gift-wrap';
import {
  unlockLegacyMessage,
  isLegacyMessageUnlocked
} from 'applesauce-common/helpers/legacy-messages';
import { getEncryptedContent } from 'applesauce-core/helpers/encrypted-content';
import { persistEncryptedContent } from 'applesauce-common/helpers/encrypted-content-cache';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { eventStore, pool } from '$lib/stores/nostr-infrastructure.svelte';
import { addressLoader } from '$lib/loaders/base.js';
import {
  getDmRelaysFromEvent,
  computeBaseGiftWrapRelays,
  loadReadTimestamps,
  saveReadTimestamps,
  advanceReadTimestamps,
  isConversationUnread,
  normalizeLegacyConversation,
  groupLegacyConversations,
  mergeDmConversations,
  filterEventsNeedingSignerUnlock,
  giftWrapSealCacheKeys,
  shouldAttemptUnlock,
  recordUnlockFailure,
  countUnlockFailures,
  LEGACY_FAILED_UNLOCK_KEY_PREFIX
} from '$lib/helpers/dm.js';
import {
  getRelayListLookupRelays,
  getWriteRelays,
  getReadRelays
} from '$lib/services/relay-service.svelte.js';
import { runtimeConfig } from '$lib/stores/config.svelte.js';
import { authenticateOnce } from '$lib/groups/relay-auth.js';
import { openLive } from '$lib/services/live-subscription.js';
import { classifyDmConversations } from '$lib/helpers/dm-trust.js';
import { getMutedPubkeys, getMutedWords } from '$lib/stores/mute-list.svelte.js';
import { parseDirectPubkeys } from '$lib/services/curated-authors-service.svelte.js';

// --- Module-level reactive state ---
let dmRelays = $state.raw(/** @type {string[]} */ ([]));
let hasDedicatedDmRelays = $state(false);
let lockedCount = $state(0);
let unlocking = $state(false);
/** Guards concurrent legacy (NIP-04) lastMessage unlock passes. */
let unlockingLegacy = false;
let readTimestamps = $state(/** @type {Record<string, number>} */ ({}));
/**
 * NIP-17 (gift-wrapped) conversations from DmConversationsModel.
 * @type {{ id: string, participants: string[], lastMessage: any }[]}
 */
let wrappedConversations = $state.raw([]);
/**
 * Legacy NIP-04 (kind 4) conversations, normalized with decrypted lastMessage
 * content and a `legacy: true` flag. Surfaced read-only and marked insecure.
 * @type {{ id: string, participants: string[], legacy: true, lastMessage: any }[]}
 */
let legacyConversations = $state.raw([]);
/** Merged, recency-sorted view of wrapped + legacy conversations. */
let dmConversations = $derived(mergeDmConversations(wrappedConversations, legacyConversations));

// --- Trust classification (known vs. requests, muted dropped) ---

/** Reactive mirror of activePubkey — classification must recompute on login. */
let selfPubkey = $state(/** @type {string | null} */ (null));
/** Pubkeys from the user's kind 3 contact list. @type {Set<string>} */
let followsPubkeys = $state.raw(new Set());
/**
 * Whether the kind-3 contact list has been resolved yet (event received, or
 * the load settled without one). Until then no conversation is shelved as a
 * request — see classifyDmConversations.
 */
let followsLoaded = $state(false);
/** @type {ReturnType<typeof setTimeout> | undefined} */
let followsSettleTimer;
/** Peers of legacy kind-4 messages the user authored. @type {Set<string>} */
let legacyOutboundPeers = $state.raw(new Set());
/** Recipients of wrapped rumors the user authored. @type {Set<string>} */
let wrappedOutboundPeers = $state.raw(new Set());
/** Deployment allowlist (welcome-DM senders etc.), hex-normalized. */
let trustedSenders = $derived(new Set(parseDirectPubkeys(runtimeConfig.dmTrustedSenders || [])));

let conversationBuckets = $derived.by(() => {
  if (!selfPubkey) return { known: dmConversations, requests: [], listed: dmConversations };
  return classifyDmConversations(dmConversations, {
    selfPubkey,
    follows: followsPubkeys,
    followsLoaded,
    mutedPubkeys: getMutedPubkeys(),
    outboundPeers: new Set([...legacyOutboundPeers, ...wrappedOutboundPeers]),
    trustedSenders,
    mutedWords: getMutedWords()
  });
});
/**
 * True while the DM service is still doing its initial fetch for the active
 * account: we've called initializeDMs but the gift-wrap subscription hasn't
 * had a chance to deliver yet. Flips to false once the first wrap arrives or
 * a deadline expires (so an empty inbox doesn't show a spinner forever).
 */
let initialFetchInProgress = $state(false);
/** @type {ReturnType<typeof setTimeout> | null} */
let initialFetchDeadlineTimer = null;
/** Grace period for a freshly initialized DM service before we declare "no DMs". */
const INITIAL_FETCH_DEADLINE_MS = 8000;

/**
 * Settle-aware status of the user's own kind 10050 DM relay list lookup.
 * - 'idle'     : not checked (logged out, or nowhere to query)
 * - 'checking' : relays asked, awaiting a 10050 or every relay's answer
 * - 'present'  : a kind 10050 exists for the user
 * - 'absent'   : every asked relay answered or failed, at least one answered,
 *                and none had a 10050
 *
 * Drives the Termi assistant's dm hint. We only conclude 'absent' after querying the user's
 * own NIP-65 write relays + identity indexers (both gate-bypassing) and giving
 * them time to respond — so we never prompt over a custom list we just hadn't
 * fetched yet. Keyed off getReplaceable(10050) to stay consistent with
 * ensureDmRelayList (otherwise "use recommended" could no-op and never hide).
 * @type {'idle' | 'checking' | 'present' | 'absent'}
 */
let dmRelayCheckStatus = $state('idle');
/**
 * The current session's own kind 10050 requests, one per relay. A clock is no
 * evidence: the indexers answered 7-13 s after the REQ on a real page load
 * while a 5 s timer had already declared an existing list absent (laoc,
 * 2026-12-03). `armed` = the write relays are known and asked too.
 * @typedef {{ asked: string[], pending: number, answered: number, armed: boolean }} DmRelayProbe
 * @type {DmRelayProbe | null}
 */
let dmRelayProbe = null;
/** Give the contact-list load this long before shelving strangers as requests. */
const FOLLOWS_SETTLE_MS = 8000;
/**
 * Callers parked in waitForDmRelayCheck(), released the moment the check
 * reaches a conclusion ('present' / 'absent') or the session ends ('idle').
 * @type {Set<(status: 'idle' | 'checking' | 'present' | 'absent') => void>}
 */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a promise-resolver registry, never read from a reactive context
const dmRelayCheckWaiters = new Set();
/**
 * Own newest message = nothing unread (QA round 3 B2).
 * @param {{ id: string, lastMessage: any }} conv
 */
function isUnread(conv) {
  return isConversationUnread(conv.id, conv.lastMessage.created_at, readTimestamps, {
    lastAuthor: conv.lastMessage.pubkey,
    self: selfPubkey
  });
}
let unreadCount = $derived.by(() => {
  let count = 0;
  // Only known conversations count toward the badge — requests stay quiet.
  for (const conv of conversationBuckets.known) {
    if (isUnread(conv)) {
      count++;
    }
  }
  return count;
});

/** @type {string | null} */
let activePubkey = null;

/** @type {import('applesauce-core/helpers/encrypted-content').EncryptedContentSigner | null} */
let activeSigner = null;

/** What a reopened gift-wrap stream asks for again: 3 days, in seconds. */
const REOPEN_LOOKBACK = 259_200;

// Plain subscriptions (not reactive)
/** @type {{ unsubscribe: () => void }[]} */
let subscriptions = [];
/** @type {(() => void) | null} */
let persistCleanup = null;

/**
 * Encrypted-content cache backing persistEncryptedContent AND the
 * decrypt-storm guard: plaintext persisted here (keyed by event id) means
 * the event never needs another signer decrypt.
 */
const dmContentCache = {
  /** @param {string} key */
  getItem: (key) => Promise.resolve(localStorage.getItem(`comcal:dm:cache:${key}`)),
  /**
   * @param {string} key
   * @param {string} value
   */
  setItem: (key, value) => Promise.resolve(localStorage.setItem(`comcal:dm:cache:${key}`, value))
};

/**
 * Debounce for the locked-wraps → batchUnlock trigger. The locked model emits
 * synchronously on insert while persistEncryptedContent restores plaintext
 * asynchronously — waiting a beat lets cache restores unlock wraps first, so
 * the signer is only asked about genuinely new messages.
 */
const UNLOCK_DEBOUNCE_MS = 400;
/** @type {ReturnType<typeof setTimeout> | null} */
let unlockDebounceTimer = null;
/**
 * URLs we've already opened a gift-wrap subscription on. Used to dedupe when
 * the relay union grows (e.g. fallback relays subscribe immediately, then
 * kind 10050 arrives and contributes additional relays). Reset on cleanup().
 * @type {Set<string>}
 */
let subscribedRelays = new SvelteSet();

/** DM relays whose NIP-42 handshake failed — retried by retryFailedUnlocks(). */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain bookkeeping, never rendered
let failedAuthRelays = new Set();

/** True while a manual retry runs (drives the notice's button state). */
let retryingUnlocks = $state(false);
/**
 * Gift wraps that threw during unlock, with their attempt count and reason.
 * Such wraps stay in GiftWrapsModel(_, false), so without this guard a relay
 * redelivery would loop batchUnlock forever — flooding reactive state and
 * tripping Svelte's effect-flush depth guard.
 *
 * IN-MEMORY ONLY, deliberately. This used to be persisted per pubkey, which
 * turned one transient signer hiccup (bunker asleep, extension locked) into a
 * message that stayed missing across every future reload (laoc, 2026-09-18).
 * The guard only has to survive a redelivery inside one session; a reload
 * must always try again. Cleared on cleanup() and by retryFailedUnlocks().
 * @type {Map<string, import('$lib/helpers/dm.js').UnlockFailure>}
 */
let unlockFailures = new SvelteMap();

/**
 * Delete the retired persisted blacklist. Users carry one from before the
 * in-memory switch; leaving it would keep hiding nothing (we no longer read
 * it) but it is stale data about their private messages.
 * @param {string} pubkey
 */
function dropLegacyFailedUnlockIds(pubkey) {
  try {
    localStorage.removeItem(`${LEGACY_FAILED_UNLOCK_KEY_PREFIX}${pubkey}`);
  } catch {
    // storage unavailable (private mode) — nothing to clean up
  }
}

// --- Public reactive getters ---

/**
 * How many messages are currently hidden because their gift wrap (or legacy
 * kind-4 payload) could not be decrypted. Surfaced by DmUnlockNotice so the
 * loss is visible instead of a silently shorter thread.
 */
export function getUnlockFailureCount() {
  return countUnlockFailures(unlockFailures);
}

/** True while retryFailedUnlocks() is working. */
export function isRetryingUnlocks() {
  return retryingUnlocks;
}

/**
 * Hand every failed wrap to the signer again: forget the attempt counts and
 * re-run the unlock over the wraps the store still holds locked. Also
 * re-authenticates DM relays whose NIP-42 handshake failed, since an
 * unauthenticated relay serves no wraps at all.
 */
export async function retryFailedUnlocks() {
  if (retryingUnlocks || !activePubkey || !activeSigner) return;
  retryingUnlocks = true;
  try {
    unlockFailures.clear();
    for (const url of failedAuthRelays) {
      const relay = pool.relay(url);
      try {
        const response = await authenticateOnce(relay, /** @type {any} */ (activeSigner));
        if (response.ok) failedAuthRelays.delete(url);
      } catch (err) {
        console.warn('[dm] auth retry failed for', url, err);
      }
    }
    const locked = await firstValueFrom(
      eventStore.model(GiftWrapsModel, activePubkey, false).pipe(take(1))
    );
    if (locked && locked.length > 0) await batchUnlock(locked);
  } finally {
    retryingUnlocks = false;
  }
}

/**
 * Mark the follow list resolved, so strangers are shelved as requests again.
 * @param {string} pubkey
 */
function settleFollows(pubkey) {
  if (activePubkey !== pubkey) return;
  followsLoaded = true;
  if (followsSettleTimer) {
    clearTimeout(followsSettleTimer);
    followsSettleTimer = undefined;
  }
}

/** @returns {string[]} */
export function getDmRelays() {
  return dmRelays;
}

/** @returns {number} */
export function getLockedCount() {
  return lockedCount;
}

/** @returns {boolean} */
export function isUnlockingDms() {
  return unlocking;
}

/** @returns {number} */
export function getUnreadDmCount() {
  return unreadCount;
}

/** @returns {boolean} Whether the user has a dedicated kind 10050 DM relay list */
export function hasDmRelayList() {
  return hasDedicatedDmRelays;
}

/**
 * @returns {'idle' | 'checking' | 'present' | 'absent'} Settle-aware status of
 * the active user's own kind 10050 lookup. Only 'absent' should trigger a
 * prompt — it means we queried the user's outbox + indexers and gave them time.
 */
export function getDmRelayCheckStatus() {
  return dmRelayCheckStatus;
}

/** Release everyone parked in waitForDmRelayCheck() with the current verdict. */
function releaseDmRelayCheckWaiters() {
  if (dmRelayCheckWaiters.size === 0) return;
  const waiters = [...dmRelayCheckWaiters];
  dmRelayCheckWaiters.clear();
  for (const resolve of waiters) resolve(dmRelayCheckStatus);
}

/**
 * The DM-relay self-check verdict as a promise rather than a snapshot.
 *
 * getDmRelayCheckStatus() is right for a UI hint — it answers "what do we know
 * right now" — but wrong for anything that *writes*: a caller seeing 'checking'
 * would have to choose between skipping the backfill (user keeps no DM inbox)
 * and publishing anyway (a replaceable kind 10050 landing on top of one we
 * merely had not fetched). This waits for the check to conclude instead.
 *
 * Affordable because the user's own kind 10050 is only where *replies* land —
 * it never routes an outgoing wrap — so no send has to block on it.
 *
 * Resolves with the verdict at hand: 'present'/'absent' once concluded, 'idle'
 * when there is no session to conclude anything about, and 'checking' if the
 * check is still open when `timeoutMs` runs out (a relay that has not answered
 * yet, or nowhere to query, keeps it open — so this can happen).
 *
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs] - Cap on the wait. Default comfortably
 *   exceeds what healthy relays need to answer.
 * @returns {Promise<'idle' | 'checking' | 'present' | 'absent'>}
 */
export function waitForDmRelayCheck({ timeoutMs = 15000 } = {}) {
  if (dmRelayCheckStatus !== 'checking') return Promise.resolve(dmRelayCheckStatus);

  return new Promise((resolve) => {
    /** @param {'idle' | 'checking' | 'present' | 'absent'} status */
    const settle = (status) => {
      clearTimeout(timer);
      dmRelayCheckWaiters.delete(settle);
      resolve(status);
    };
    const timer = setTimeout(() => settle(dmRelayCheckStatus), timeoutMs);
    dmRelayCheckWaiters.add(settle);
  });
}

/**
 * Ask each relay itself for the user's kind 10050, outside the batched address
 * loader: its stages end on a timeout that looks like "nothing found". Events
 * go to the store; the verdict waits for the answers.
 * @param {string} pubkey
 * @param {string[]} relays
 */
function probeDmRelayList(pubkey, relays) {
  const probe = dmRelayProbe;
  if (!probe) return;
  for (const url of relays) {
    if (probe.asked.includes(url)) continue;
    probe.asked.push(url);
    probe.pending++;
    /** @param {boolean} answered EOSE; an error or timeout says nothing */
    const done = (answered) => {
      probe.pending--;
      if (answered) probe.answered++;
      maybeSettleDmRelayCheck(pubkey, probe);
    };
    try {
      subscriptions.push(
        pool
          .relay(url)
          .request({ kinds: [10050], authors: [pubkey] })
          .subscribe({
            next: (/** @type {any} */ event) => eventStore.add(event),
            error: () => done(false),
            complete: () => done(true)
          })
      );
    } catch {
      done(false);
    }
  }
}

/**
 * Conclude once every asked relay has answered or failed. With no real answer
 * at all the check stays 'checking': the hint stays hidden and nothing is
 * backfilled over a list we could not see.
 * shortcut: one EOSE beside failed relays is enough for 'absent'; raise the bar
 * (majority, or the write relays) if a false hint shows up again.
 * @param {string} pubkey
 * @param {DmRelayProbe} probe
 */
function maybeSettleDmRelayCheck(pubkey, probe) {
  if (probe !== dmRelayProbe || !probe.armed || probe.pending > 0 || probe.answered === 0) return;
  settleDmRelayCheck(pubkey);
}

/**
 * 'present' if a kind 10050 landed in the store, otherwise 'absent'. Guarded
 * against stale fires from a session that has since switched.
 * @param {string} pubkey
 */
function settleDmRelayCheck(pubkey) {
  if (activePubkey !== pubkey) return;
  if (dmRelayCheckStatus !== 'checking') return;
  // Gate on relay COUNT, not mere existence: an empty 10050 (e.g. after removing
  // the last relay) leaves the user unreachable and must still prompt the nudge.
  const event = eventStore.getReplaceable(10050, pubkey);
  dmRelayCheckStatus = event && getDmRelaysFromEvent(event).length > 0 ? 'present' : 'absent';
  releaseDmRelayCheckWaiters();
}

/**
 * The RAW, unclassified conversation list — includes strangers' request
 * conversations and muted-word spam. Notification surfaces (dashboard
 * widget, inbox page, dropdown, summary card) must use
 * getKnownDmConversations() instead: requests stay quiet everywhere outside
 * the DM view's requests folder (botrift dashboard spam, laoc 2026-09-01).
 * @returns {{ id: string, participants: string[], lastMessage: any, legacy?: boolean }[]}
 */
export function getDmConversations() {
  return dmConversations;
}

/**
 * Conversations with known senders (followed, replied-to, trusted, or self).
 * @returns {{ id: string, participants: string[], lastMessage: any, legacy?: boolean }[]}
 */
export function getKnownDmConversations() {
  return conversationBuckets.known;
}

/**
 * The DM view's main list: known conversations plus, until the contact list
 * has loaded, the ones nobody can judge yet. The DM view only — every quiet
 * surface reads getKnownDmConversations().
 * @returns {{ id: string, participants: string[], lastMessage: any, legacy?: boolean }[]}
 */
export function getListedDmConversations() {
  return conversationBuckets.listed;
}

/**
 * Message requests: conversations from strangers. Muted senders appear in
 * neither list.
 * @returns {{ id: string, participants: string[], lastMessage: any, legacy?: boolean }[]}
 */
export function getDmRequestConversations() {
  return conversationBuckets.requests;
}

/**
 * @returns {boolean} True when the initial fetch window has closed — either
 * because the conversation model emitted a non-empty list or the deadline
 * expired. While true, an empty `dmConversations` means "no DMs"; while false,
 * it means "still fetching, don't show empty state yet".
 */
export function hasInitialDmsLoaded() {
  return !initialFetchInProgress;
}

/** @returns {{ id: string, participants: string[], lastMessage: any }[]} */
export function getUnreadDmConversations() {
  return conversationBuckets.known.filter(isUnread);
}

/** Mark all DM conversations as read (latest message timestamp each). */
export function markAllDmConversationsAsRead() {
  if (dmConversations.length === 0) return;
  /** @type {Record<string, number>} */
  const updates = {};
  for (const conv of dmConversations) {
    updates[conv.id] = conv.lastMessage.created_at;
  }
  advanceReadMarkers(updates);
}

/**
 * Mark a conversation as read up to the given timestamp.
 *
 * Markers only move forward: callers pass the newest message they currently
 * show, which right after a reload is a partial view (see
 * advanceReadTimestamps). Passing an older timestamp is a no-op.
 * @param {string} conversationId
 * @param {number} timestamp
 */
export function markConversationAsRead(conversationId, timestamp) {
  advanceReadMarkers({ [conversationId]: timestamp });
  // Recompute unread count will happen via $effect in components or
  // next time getUnreadDmCount is called after conversations update
}

/**
 * Read marker of a conversation (0 = never read), for the "new messages" line.
 * @param {string} conversationId
 */
export function getConversationReadAt(conversationId) {
  return readTimestamps[conversationId] ?? 0;
}

/**
 * Apply forward-only marker updates and persist them when anything changed.
 * @param {Record<string, number | undefined>} updates
 */
function advanceReadMarkers(updates) {
  const next = advanceReadTimestamps(readTimestamps, updates);
  const changed = Object.keys(next).some((id) => next[id] !== readTimestamps[id]);
  if (!changed) return;
  readTimestamps = next;
  if (activePubkey) {
    saveReadTimestamps(activePubkey, next);
  }
}

/**
 * Check if a specific conversation has unread messages.
 * @param {string} conversationId
 * @param {number} lastMessageTimestamp
 * @param {string} [lastAuthor] pubkey of the newest message — pass it where
 *   the conversation is at hand; omitted, it is looked up in the list
 * @returns {boolean}
 */
export function isDmConversationUnread(conversationId, lastMessageTimestamp, lastAuthor) {
  let author = lastAuthor;
  if (author === undefined) {
    const conv = dmConversations.find((c) => c.id === conversationId);
    author =
      conv?.lastMessage?.created_at === lastMessageTimestamp ? conv.lastMessage.pubkey : undefined;
  }
  return isConversationUnread(conversationId, lastMessageTimestamp, readTimestamps, {
    lastAuthor: author,
    self: selfPubkey
  });
}

/**
 * NIP-04 decrypt the given legacy messages in place using the active account's
 * signer (kept in this service so components don't need signer access). The
 * plaintext is cached on each event and written back to the EventStore, which
 * re-emits the LegacyMessagesGroup model so the thread re-renders decrypted.
 * Already-unlocked and previously-failed messages are skipped.
 *
 * Resolves with the set of message ids that could not be decrypted (failed this
 * call or in a prior one), so the caller can render a "couldn't decrypt"
 * placeholder rather than a silent blank bubble. The underlying decrypt error
 * is logged so the actual failure cause (malformed ciphertext, key mismatch,
 * non-standard kind-4 content) is diagnosable.
 * @param {import('nostr-tools').NostrEvent[]} messages
 * @returns {Promise<Set<string>>}
 */
export async function ensureLegacyMessagesUnlocked(messages) {
  /** @type {Set<string>} */
  const failedIds = new SvelteSet();
  if (!activeSigner || !activePubkey) return failedIds;
  const pubkey = activePubkey;
  // Skip messages whose plaintext is cached — restore handles them promptless.
  // (plain local lookup set, not reactive state)
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const needSigner = new Set(
    (await filterEventsNeedingSignerUnlock(messages, dmContentCache, isLegacyMessageUnlocked)).map(
      (e) => e.id
    )
  );
  for (const msg of messages) {
    if (activePubkey !== pubkey) return failedIds;
    if (!needSigner.has(msg.id)) continue;
    if (!shouldAttemptUnlock(unlockFailures, msg.id)) {
      failedIds.add(msg.id);
      continue;
    }
    try {
      await unlockLegacyMessage(msg, pubkey, /** @type {any} */ (activeSigner));
      unlockFailures.delete(msg.id);
    } catch (err) {
      console.warn('[dm] failed to unlock legacy message:', msg.id, err);
      recordUnlockFailure(unlockFailures, msg.id, err);
      failedIds.add(msg.id);
    }
  }
  return failedIds;
}

/**
 * Backfill a legacy (NIP-04) thread's history from the correspondent's relays.
 *
 * The standing gift-wrap subscription requests kind-4 DMs only on the *user's*
 * own DM/NIP-65 relays. A NIP-04-only peer (e.g. Primal) publishes their
 * messages to *their* write relays, which the user may not subscribe to — so
 * the peer's inbound kind-4 events never reach the EventStore and the thread
 * shows only the user's own outbound messages. This one-shot fetch pulls both
 * directions of the 1:1 kind-4 history from the correspondent's write relays
 * (plus the user's DM relays and fallback) into the store, where the
 * LegacyMessagesGroup model picks them up.
 * @param {string} self
 * @param {string} correspondent
 * @returns {Promise<void>}
 */
export async function fetchLegacyConversationHistory(self, correspondent) {
  if (!self || !correspondent) return;
  const correspondentRelays = await getWriteRelays(correspondent).catch(() => []);
  const relays = [
    ...correspondentRelays,
    ...dmRelays,
    ...(runtimeConfig.fallbackRelays || [])
  ].filter((r, i, arr) => arr.indexOf(r) === i);
  if (relays.length === 0) return;
  await new Promise((resolve) => {
    const sub = pool
      .request(relays, [
        { kinds: [4], '#p': [self], authors: [correspondent] },
        { kinds: [4], '#p': [correspondent], authors: [self] }
      ])
      .pipe(mapEventsToStore(eventStore))
      .subscribe({ complete: () => resolve(undefined), error: () => resolve(undefined) });
    // Safety net: pool.request completes on EOSE (3s synthetic timeout per
    // relay), but bound the wait so a stuck relay can't hang the backfill.
    setTimeout(() => {
      sub.unsubscribe();
      resolve(undefined);
    }, 6000);
  });
}

// --- Lifecycle ---

/**
 * Initialize DM service for a logged-in user.
 * Call on login (from accounts.svelte.js).
 * @param {string} pubkey
 * @param {import('applesauce-core/helpers/encrypted-content').EncryptedContentSigner} signer
 */
export function initializeDMs(pubkey, signer) {
  cleanup(); // Clean up any previous session

  activePubkey = pubkey;
  selfPubkey = pubkey;
  activeSigner = signer;
  readTimestamps = loadReadTimestamps(pubkey);
  dropLegacyFailedUnlockIds(pubkey);

  // Follows feed the known/requests classification. Nothing else on this route
  // pulls the kind-3 contact list into the EventStore — the contacts store is
  // only mounted by the dashboard/profile surfaces — so landing on /c/messages
  // directly left `follows` empty and shelved real conversations as requests
  // (laoc, 2026-09-18). Load it here as well as mirroring it.
  const contactsLoadSub = addressLoader({
    kind: 3,
    pubkey,
    relays: [...getRelayListLookupRelays(), ...(runtimeConfig.fallbackRelays || [])]
  }).subscribe({
    error: () => settleFollows(pubkey)
  });
  subscriptions.push(contactsLoadSub);

  const followsSub = eventStore.replaceable(3, pubkey).subscribe((event) => {
    if (!event) return; // replaceable() emits undefined before anything loads
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- $state.raw set, replaced wholesale
    followsPubkeys = new Set(
      (event?.tags || []).filter((t) => t[0] === 'p' && t[1]).map((t) => t[1])
    );
    settleFollows(pubkey);
  });
  subscriptions.push(followsSub);

  // A user with no contact list at all would otherwise never shelve a request.
  followsSettleTimer = setTimeout(() => settleFollows(pubkey), FOLLOWS_SETTLE_MS);

  // Wrapped messages (text or file, not reactions) the user authored mark
  // their recipients as replied-to peers (an answered request is a known
  // conversation from then on). Read from the shared, throttled DmRumorsModel:
  // a second full model over every gift wrap re-ran on each unlock update.
  const outboundSub = /** @type {import('rxjs').Observable<any[]>} */ (
    eventStore.model(DmRumorsModel, pubkey)
  ).subscribe((rumors) => {
    /** @type {Set<string>} */
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built locally, assigned to $state.raw
    const peers = new Set();
    for (const rumor of rumors || []) {
      if (rumor.pubkey !== pubkey || !isDmMessageRumor(rumor)) continue;
      for (const tag of rumor.tags || []) {
        if (tag[0] === 'p' && tag[1] && tag[1] !== pubkey) peers.add(tag[1]);
      }
    }
    wrappedOutboundPeers = peers;
  });
  subscriptions.push(outboundSub);

  // Open the initial-fetch window: while this is true, an empty conversation
  // list is interpreted as "still fetching" rather than "zero DMs". Closes on
  // the first non-empty model emission, or when the deadline expires (so an
  // account with no DMs eventually shows the empty state instead of spinning
  // forever).
  initialFetchInProgress = true;
  if (initialFetchDeadlineTimer) clearTimeout(initialFetchDeadlineTimer);
  initialFetchDeadlineTimer = setTimeout(() => {
    initialFetchInProgress = false;
    initialFetchDeadlineTimer = null;
  }, INITIAL_FETCH_DEADLINE_MS);

  // Begin the DM-relay self-check. Settles to 'present'/'absent' once a 10050
  // arrives (2c) or every asked relay has answered (probeDmRelayList).
  dmRelayCheckStatus = 'checking';
  /** @type {DmRelayProbe} */
  const probe = { asked: [], pending: 0, answered: 0, armed: false };
  dmRelayProbe = probe;

  // 1. Set up encrypted content persistence (survives page reloads)
  persistCleanup = persistEncryptedContent(eventStore, dmContentCache);

  // 2. Subscribe to gift wraps on the UNION of the user's NIP-65 write relays,
  //    app fallback relays, and (once it loads) the user's kind 10050 DM relay
  //    list. Why a union and not just kind 10050? In the wild, senders often
  //    publish wraps to *their* preferred relays rather than the recipient's
  //    declared DM relays — so a recipient who only listens on their kind 10050
  //    set will miss most of their messages. Listening on write+fallback covers
  //    those, and adding kind 10050 ensures we still pick up wraps from senders
  //    who do honor it. Subscriptions are added incrementally as relay sources
  //    resolve; we never tear down once subscribed.

  // 2a. Load user's kind 10050 DM relay list (async lookup)
  const lookupRelays = getRelayListLookupRelays();
  if (lookupRelays.length > 0) {
    const relayLoadSub = addressLoader({
      kind: 10050,
      pubkey,
      relays: lookupRelays
    }).subscribe();
    subscriptions.push(relayLoadSub);
    probeDmRelayList(pubkey, lookupRelays);
  }

  // 2b. Subscribe immediately to NIP-65 read + write + app fallback relays —
  //     where wraps land before a kind 10050 exists (senders route to the
  //     recipient's inbox/read relays). Doesn't wait for kind 10050. A standing
  //     REQ replays stored events, so this also recovers already-sent wraps.
  (async () => {
    if (activePubkey !== pubkey) return; // session switched while awaiting
    // Read relays matter as much as write: NIP-17 senders route wraps to the
    // recipient's kind 10050 OR their NIP-65 *inbox* (read) relays. Listening on
    // write-only would miss every wrap delivered to read relays — notably DMs
    // sent before the user published a 10050. See computeBaseGiftWrapRelays.
    const [writeRelays, readRelays] = await Promise.all([
      getWriteRelays(pubkey),
      getReadRelays(pubkey)
    ]);
    if (activePubkey !== pubkey) return;
    /** @type {string[]} */
    const fallback = runtimeConfig.fallbackRelays || [];
    const baseRelays = computeBaseGiftWrapRelays(writeRelays, readRelays, fallback);
    if (baseRelays.length > 0) {
      addRelaysToGiftWrapSub(pubkey, baseRelays);
    }

    // Also query the user's own outbox for their kind 10050 — block 2a only
    // hits the identity indexers, but a user may have published their DM relay
    // list solely to their personal write relays. Without this we could wrongly
    // declare the list absent and prompt over a real one.
    if (writeRelays.length > 0) {
      const writeRelay10050Sub = addressLoader({
        kind: 10050,
        pubkey,
        relays: writeRelays
      }).subscribe();
      subscriptions.push(writeRelay10050Sub);
    }

    // The verdict needs the write relays' answers too; with no relay to ask
    // at all the status stays 'checking' and the hint hidden.
    probeDmRelayList(pubkey, writeRelays);
    probe.armed = true;
    maybeSettleDmRelayCheck(pubkey, probe);
  })();

  // 2c. Watch kind 10050; merge any additional relays into the gift-wrap union.
  const relayListSub = eventStore.replaceable(10050, pubkey).subscribe((event) => {
    if (!event) return; // replaceable() emits undefined before anything loads
    const newRelays = getDmRelaysFromEvent(event);
    // Only a 10050 that actually lists relays satisfies the self-check. An empty
    // one leaves the user unreachable, so we leave the status 'checking' and let
    // the relays' answers conclude 'absent' (matches settleDmRelayCheck and
    // ensureDmRelayList, which now both gate on relay count, not existence).
    if (newRelays.length === 0) return;
    dmRelayCheckStatus = 'present';
    releaseDmRelayCheckWaiters();
    hasDedicatedDmRelays = true;
    const additions = newRelays.filter((r) => !subscribedRelays.has(r));
    if (additions.length > 0) {
      addRelaysToGiftWrapSub(pubkey, additions);
    }
  });
  subscriptions.push(relayListSub);

  // 4. Watch locked gift wraps for batch unlock.
  //    Skip wraps that previously failed to unlock (corrupt wrap, key
  //    mismatch, etc.): those stay in GiftWrapsModel(_, false), so without
  //    this guard a relay redelivery would loop batchUnlock indefinitely,
  //    flipping reactive state and tripping Svelte's effect-flush depth
  //    guard. Pattern mirrors the upstream applesauce gift-wrap example.
  const lockedSub = eventStore.model(GiftWrapsModel, pubkey, false).subscribe((wraps) => {
    const tryable = (wraps || []).filter((w) => shouldAttemptUnlock(unlockFailures, w.id));
    lockedCount = tryable.length;
    if (tryable.length > 0 && !unlocking) {
      // Debounced: give persistEncryptedContent's async restore a head start
      // so cached wraps unlock without signer prompts (batchUnlock re-checks
      // both the unlocked state and the cache per wrap).
      if (unlockDebounceTimer) clearTimeout(unlockDebounceTimer);
      unlockDebounceTimer = setTimeout(() => {
        unlockDebounceTimer = null;
        if (!unlocking) batchUnlock(tryable);
      }, UNLOCK_DEBOUNCE_MS);
    }
  });
  subscriptions.push(lockedSub);

  // 5. Watch NIP-17 (gift-wrapped) conversations for the list + unread count.
  // DmConversationsModel's untyped params (wrapped-dm.js) leave its return type
  // as `{}` under checkJs; cast the observable so the callback stays typed here
  // without touching that file (Task 3's, out of scope for this change).
  const convSub = /**
   * @type {import('rxjs').Observable<
   *   { id: string, participants: string[], lastMessage: any }[]
   * >}
   */ (eventStore.model(DmConversationsModel, pubkey)).subscribe((conversations) => {
    wrappedConversations = conversations || [];
    closeInitialFetchWindowIfReady();
  });
  subscriptions.push(convSub);

  // 6. Watch legacy NIP-04 (kind 4) conversations. These come from clients
  //    (e.g. Primal) that never adopted NIP-17 — marked insecure but writable.
  //    The kind-4 events are pulled into the store by the same gift-wrap
  //    subscription (which also requests kind 4 in both directions — see
  //    subscribeToGiftWraps). We group both inbound and outbound here (the
  //    applesauce LegacyMessagesGroups model indexes inbound only, so the list
  //    wouldn't reflect threads you started or your own latest reply). Each
  //    lastMessage must be NIP-04 decrypted before we can show a preview, so we
  //    unlock locked ones and rebuild on the next emission once cached.
  const legacySub = eventStore
    .timeline([
      { kinds: [4], '#p': [pubkey] },
      { kinds: [4], authors: [pubkey] }
    ])
    .subscribe((/** @type {any[]} */ messages) => {
      // Legacy kind-4s authored by the user mark their p-tagged peers as
      // replied-to (mirrors the wrapped-rumor outbound tracking above).
      /** @type {Set<string>} */
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- built locally, assigned to $state.raw
      const outbound = new Set();
      for (const msg of messages || []) {
        if (msg.pubkey !== pubkey) continue;
        for (const tag of msg.tags || []) {
          if (tag[0] === 'p' && tag[1] && tag[1] !== pubkey) outbound.add(tag[1]);
        }
      }
      legacyOutboundPeers = outbound;

      /** @type {{ id: string, participants: string[], lastMessage: any }[]} */
      const list = groupLegacyConversations(messages || []);
      legacyConversations = list.map((conv) =>
        normalizeLegacyConversation(conv, getEncryptedContent(conv.lastMessage) ?? '')
      );
      closeInitialFetchWindowIfReady();

      const lockedLast = list
        .map((c) => c.lastMessage)
        .filter(
          (msg) =>
            msg &&
            !isLegacyMessageUnlocked(msg) &&
            shouldAttemptUnlock(unlockFailures, /** @type {any} */ (msg).id)
        );
      if (lockedLast.length > 0 && !unlockingLegacy) {
        batchUnlockLegacy(pubkey, lockedLast);
      }
    });
  subscriptions.push(legacySub);
}

/**
 * Close the initial-fetch window once any conversation source has produced a
 * non-empty list. Models emit `[]` synchronously on subscribe before relays
 * respond; treating that as "loaded" would flash the empty state.
 */
function closeInitialFetchWindowIfReady() {
  if (!initialFetchInProgress) return;
  if (wrappedConversations.length === 0 && legacyConversations.length === 0) return;
  initialFetchInProgress = false;
  if (initialFetchDeadlineTimer) {
    clearTimeout(initialFetchDeadlineTimer);
    initialFetchDeadlineTimer = null;
  }
}

/** Clean up all subscriptions. Call on logout. */
export function cleanup() {
  for (const sub of subscriptions) {
    sub.unsubscribe();
  }
  subscriptions = [];
  persistCleanup?.();
  persistCleanup = null;
  if (unlockDebounceTimer) {
    clearTimeout(unlockDebounceTimer);
    unlockDebounceTimer = null;
  }

  activePubkey = null;
  selfPubkey = null;
  activeSigner = null;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- $state.raw set, replaced wholesale
  followsPubkeys = new Set();
  followsLoaded = false;
  if (followsSettleTimer) {
    clearTimeout(followsSettleTimer);
    followsSettleTimer = undefined;
  }
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- $state.raw set, replaced wholesale
  legacyOutboundPeers = new Set();
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- $state.raw set, replaced wholesale
  wrappedOutboundPeers = new Set();
  dmRelays = [];
  hasDedicatedDmRelays = false;
  lockedCount = 0;
  unlocking = false;
  unlockingLegacy = false;
  readTimestamps = {};
  wrappedConversations = [];
  legacyConversations = [];
  if (initialFetchDeadlineTimer) {
    clearTimeout(initialFetchDeadlineTimer);
    initialFetchDeadlineTimer = null;
  }
  initialFetchInProgress = false;
  dmRelayProbe = null;
  dmRelayCheckStatus = 'idle';
  // Nothing more will ever be concluded for this session — a waiter left
  // parked here would hang until its own timeout.
  releaseDmRelayCheckWaiters();
  unlockFailures = new SvelteMap();
  subscribedRelays = new SvelteSet();
  retryingUnlocks = false;
}

/**
 * Add the given relays to the active gift-wrap subscription union, deduping
 * against any URLs already subscribed. Called both for the initial base set
 * (NIP-65 write + fallback) and for kind 10050 additions as they arrive.
 * @param {string} pubkey
 * @param {string[]} relays
 */
function addRelaysToGiftWrapSub(pubkey, relays) {
  const newRelays = relays.filter((r) => !subscribedRelays.has(r));
  if (newRelays.length === 0) return;
  for (const r of newRelays) subscribedRelays.add(r);
  dmRelays = [...subscribedRelays];
  subscribeToGiftWraps(pubkey, newRelays);
}

// --- Internal ---

/**
 * Subscribe to kind 1059 gift wraps on the user's DM relays.
 * @param {string} pubkey
 * @param {string[]} relays
 */
function subscribeToGiftWraps(pubkey, relays) {
  // One leg per relay, without a liveness source: on fresh login the DM
  // relays were *just* created when kind 10050 arrived — none are connected
  // yet — and any health filtering here would drop them all and leave the
  // subscription silent forever (applesauce v6's `ignoreOffline` did exactly
  // that; v7 replaced it with the pool's opt-in liveness, which this pool does
  // not configure). openLive reopens a leg after an outage or a sleep; the
  // pool alone gives up after a few seconds and new messages then only
  // arrived with the next reload.
  // Request NIP-17 gift wraps (#p=user) plus legacy NIP-04 kind-4 DMs in both
  // directions (#p=user for inbound, authors=user for the user's own historical
  // sends from other clients). All land in the EventStore; the respective
  // applesauce models split them back out.
  // A reopen asks only for the recent past, not the whole history again.
  // Gift wraps are back-dated by up to two days (NIP-59), hence the margin.
  const stop = openLive(
    relays,
    (reopened) => {
      const recent = reopened ? { since: Math.floor(Date.now() / 1000) - REOPEN_LOOKBACK } : {};
      return [
        { kinds: [1059], '#p': [pubkey], ...recent },
        { kinds: [4], '#p': [pubkey], ...recent },
        { kinds: [4], authors: [pubkey], ...recent }
      ];
    },
    (event) => {
      if (event && typeof event === 'object' && 'id' in event) eventStore.add(event);
    }
  );
  subscriptions.push({ unsubscribe: stop });

  // NIP-42 auth: many DM relays (e.g. auth.nostr1.com, haven.*) require AUTH
  // before they will return events. Without this, req() parks indefinitely in
  // applesauce-relay's waitForAuth gate and the gift-wrap stream is silent —
  // no events, no EOSE, no error. We subscribe to each DM relay's challenge$
  // and authenticate using the active signer when a challenge arrives.
  // Scoped to DM relays only: the user explicitly designated these for
  // personal messaging, so identifying ourselves via NIP-42 to them is
  // appropriate. Pool-wide auto-auth would leak the user's pubkey to every
  // relay the app touches.
  for (const url of relays) {
    const relay = pool.relay(url);
    const authSub = relay.challenge$.pipe(filter((c) => !!c)).subscribe(async () => {
      if (!activeSigner) return;
      // authenticateOnce keeps the `relay.authenticated` check this call site
      // already had, and adds the part it was missing: two challenge
      // emissions arriving before the first handshake resolves would
      // otherwise send two AUTHs, and the relay refuses the second in a way
      // that marks the whole connection unauthenticated.
      //
      // activeSigner is typed as EncryptedContentSigner (narrow shape used
      // for unlocking gift wraps). The real account signer also implements
      // AuthSigner.signEvent — cast to access it.
      const response = await authenticateOnce(relay, /** @type {any} */ (activeSigner));
      if (response.ok) {
        failedAuthRelays.delete(url);
      } else {
        // A relay that refuses AUTH serves no gift wraps at all (Ditto and
        // haven both close the REQ with `auth-required:`), so remember it for
        // the manual retry instead of leaving a console line as the only trace.
        failedAuthRelays.add(url);
        console.warn('[dm] auth failed for', url, response.message);
      }
    });
    subscriptions.push(authSub);
  }
}

/**
 * Batch-unlock gift wraps using the active signer.
 * Processes in chunks to avoid blocking the UI.
 * @param {import('nostr-tools').NostrEvent[]} wraps
 */
async function batchUnlock(wraps) {
  if (!activeSigner) return;

  unlocking = true;
  const BATCH_SIZE = 5;
  // Skip wraps whose plaintext is already in the cache — the restore
  // pipeline unlocks those without any signer interaction.
  wraps = await filterEventsNeedingSignerUnlock(
    wraps,
    dmContentCache,
    isGiftWrapUnlocked,
    giftWrapSealCacheKeys
  );
  let failedThisRun = 0;

  for (let i = 0; i < wraps.length; i += BATCH_SIZE) {
    const batch = wraps.slice(i, i + BATCH_SIZE);
    const promises = batch.map(async (wrap) => {
      // Skip already-unlocked wraps
      if (isGiftWrapUnlocked(wrap)) return;
      try {
        await unlockGiftWrap(wrap, /** @type {any} */ (activeSigner));
        unlockFailures.delete(wrap.id);
      } catch (err) {
        const { reason } = recordUnlockFailure(unlockFailures, wrap.id, err);
        console.warn(`Failed to unlock gift wrap (${reason}):`, wrap.id, err);
        failedThisRun++;
      }
    });
    await Promise.all(promises);

    // Yield to UI between batches
    if (i + BATCH_SIZE < wraps.length) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  if (failedThisRun > 0) {
    console.warn(
      `[dm] ${failedThisRun} gift wrap(s) could not be unlocked this run; ` +
        'they stay visible as a retry prompt instead of being dropped'
    );
  }
  unlocking = false;
}

/**
 * NIP-04 decrypt a batch of legacy lastMessage events so the conversation list
 * can show a plaintext preview. unlockLegacyMessage caches the plaintext on the
 * event and updates the EventStore, which re-emits LegacyMessagesGroups — the
 * subscription then rebuilds legacyConversations with decrypted previews.
 * Failed ids are remembered (shared guard with gift wraps; keyed by event id)
 * so a relay redelivery doesn't loop. The conversation thread independently
 * unlocks the full message history when opened.
 * @param {string} pubkey
 * @param {import('nostr-tools').NostrEvent[]} messages
 */
async function batchUnlockLegacy(pubkey, messages) {
  if (activePubkey !== pubkey) return;
  unlockingLegacy = true;
  try {
    await ensureLegacyMessagesUnlocked(messages);
  } finally {
    unlockingLegacy = false;
  }
}
