/**
 * GroupChat — NIP-29 relay-group chat wiring.
 *
 * A fake pool serves one group relay: metadata (39000) + members (39002) via
 * request(), kind-9/-7 events via subscription(); the REAL applesauce
 * EventStore + TimelineModel sit in the middle, so what's under test is the
 * actual data path (relay -> store -> model -> rows) plus the publish
 * contracts: kind 9 h-tagged messages, 9021 join to the GROUP relay, and the
 * kind-10009 list mirror through publishEventOptimistic.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/svelte';
import { typeIntoEditor } from './fixtures/editor.js';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools';
// Real module (not mocked): the walledchat auth-required retry exercises the
// actual one-AUTH-per-challenge guard, so its attempt cache must be cleared
// between tests the same way a fresh page load would start clean.
import { __resetAuthAttempts } from '$lib/groups/relay-auth.js';
import { buildAppShareTemplate } from '$lib/webxdc/session-events.js';
import { goto } from '$app/navigation';
import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';

// REAL keys + signatures: the mock feeds a real applesauce EventStore, which
// rejects events whose id/sig don't verify — fakes would silently vanish and
// every "renders X" assertion would pass vacuously on an empty timeline.
const MY_SK = generateSecretKey();
const OTHER_SK = generateSecretKey();
const RELAY_SK = generateSecretKey();
const ME = getPublicKey(MY_SK);
const OTHER = getPublicKey(OTHER_SK);
const GROUP_RELAY = 'wss://groups.example.com/';

/** @param {any} template @param {Uint8Array} sk */
function signWith(template, sk) {
  return finalizeEvent({ content: '', tags: [], created_at: 1700000000, ...template }, sk);
}

const metadataEvent = signWith(
  {
    kind: 39000,
    // `private` alongside the dead `public`/`open` tags of an older draft:
    // this group IS members-only, and a reader that trusts the old tags would
    // say the opposite.
    tags: [
      ['d', 'beechat'],
      ['name', 'Bee Chat'],
      ['about', 'buzzing'],
      ['private'],
      ['public'],
      ['open']
    ]
  },
  RELAY_SK
);
// ME is on the roster: the composer only renders for members now (the
// join-bar tests below cover the non-member view via openchat/ghostchat).
const membersEvent = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'beechat'],
      ['p', getPublicKey(OTHER_SK)],
      ['p', getPublicKey(MY_SK)]
    ]
  },
  RELAY_SK
);
const chatEvent = signWith(
  { kind: 9, content: 'hello from armada', tags: [['h', 'beechat']] },
  OTHER_SK
);
// A SECOND group, world-readable (no `private` tag), for the disclosure-line
// test that needs a 39000 lacking it — the primary `beechat` fixture is
// deliberately private (see below) and reused by most other tests here.
const metadataEventOpen = signWith(
  {
    kind: 39000,
    tags: [
      ['d', 'openchat'],
      ['name', 'Open Chat']
    ]
  },
  RELAY_SK
);
const membersEventOpen = signWith({ kind: 39002, tags: [['d', 'openchat']] }, RELAY_SK);
// The roster AFTER an accepted self-join: the relay's own put-user (kind
// 9000, not modelled here — only its RESULT, the updated 39002, is
// observable to this component) lands ME on the roster. Served by the mock
// once REAL wall-clock time has passed since the 9021 was actually
// published (see `openchatJoinPublishedAt` / `pool.relay().request` below)
// — simulating a relay slower than pyramid's ~100ms, to exercise the
// join-specific follow-up bump rather than the immediate one.
const membersEventOpenJoined = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'openchat'],
      ['p', ME]
    ]
  },
  RELAY_SK
);
// A THIRD group: no `private` tag (same shape as `openchat`), but reached
// through a relay whose NIP-11 declares every read gated behind NIP-42 — the
// live buzz-relay case (finding 2): the absence of `private` must NOT read as
// "world" there, only as "members". Carries a real member so the disclosure
// line's numeric-suppression rule (finding 5, size === 0 hides the line)
// doesn't swallow this fixture's whole point.
const metadataEventAuthNoPrivate = signWith(
  {
    kind: 39000,
    tags: [
      ['d', 'authchat'],
      ['name', 'Auth Chat']
    ]
  },
  RELAY_SK
);
const membersEventAuthNoPrivate = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'authchat'],
      ['p', OTHER]
    ]
  },
  RELAY_SK
);
// A FOURTH group: private, but with an EMPTY roster (no `p` tags) — finding 5:
// "readable by 0 members" is not a real disclosure, it's "we haven't heard
// from the roster yet" indistinguishable from "genuinely nobody", so the line
// must be suppressed entirely rather than print the number.
const metadataEventEmptyRoster = signWith(
  { kind: 39000, tags: [['d', 'emptychat'], ['name', 'Empty Chat'], ['private']] },
  RELAY_SK
);
const membersEventEmptyRoster = signWith({ kind: 39002, tags: [['d', 'emptychat']] }, RELAY_SK);
// A FIFTH group, `hangchat`: the live pyramid shape for an AUTHENTICATED
// NON-MEMBER of a members-tier channel (groups.edufeed.org, reproduced four
// times). The roster REQ hands over the 39000 and a 39002 that simply does
// not list me, and then NEVER terminates — no CLOSE `restricted`, no error,
// no completion applesauce surfaces; its own REQ timeout tears the
// subscription down silently. The messages subscription hangs the same way.
// Nothing in either stream ever says "you are not a member", so only a
// bounded floor in the component can answer this.
const metadataEventHang = signWith(
  {
    kind: 39000,
    tags: [['d', 'hangchat'], ['name', 'Hang Chat'], ['private'], ['closed']]
  },
  RELAY_SK
);
const membersEventHang = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'hangchat'],
      ['p', OTHER]
    ]
  },
  RELAY_SK
);
// `adminchat`: a private + closed channel where I am a 39001 ADMIN but the
// 39002 member list does NOT include me. NIP-29 (and root-roster.js) count
// admins as members, so the Join/Leave affordance must treat me as already-in
// — the creator of a moderated community is seated as an admin and must NOT be
// shown "request to join" their own channel (self-approval loop). Roster loads
// cleanly here (isolating the header-button gate from the auth-race path).
const metadataEventAdmin = signWith(
  {
    kind: 39000,
    tags: [['d', 'adminchat'], ['name', 'Admin Chat'], ['private'], ['closed']]
  },
  RELAY_SK
);
const adminsEventAdmin = signWith(
  {
    kind: 39001,
    tags: [
      ['d', 'adminchat'],
      ['p', ME, 'admin']
    ]
  },
  RELAY_SK
);
const membersEventAdmin = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'adminchat'],
      ['p', OTHER]
    ]
  },
  RELAY_SK
);
// A message from OTHER inside `adminchat`, so the moderation tests have
// something for the admin (ME) to delete. h-scoped to adminchat only — the
// shared beechat fixtures must not gain a deletable row in every other test.
const adminChatMessage = signWith(
  { kind: 9, content: 'spam in the admin channel', tags: [['h', 'adminchat']] },
  OTHER_SK
);
// A second one for the bulk-delete test, which runs first and removes it, so
// the single-delete test still finds exactly one deletable row.
const adminChatMessage2 = signWith(
  { kind: 9, content: 'more spam', tags: [['h', 'adminchat']] },
  OTHER_SK
);
// A relay-observed moderation deletion (kind 9005) for `modchat`'s only
// message — the incoming-deletion test. Own fixture group rather than
// beechat: a 9005 fed through the SHARED eventStore would hide the target
// from every later test's timeline too.
const metadataEventMod = signWith(
  { kind: 39000, tags: [['d', 'modchat'], ['name', 'Mod Chat'], ['private']] },
  RELAY_SK
);
const membersEventMod = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'modchat'],
      ['p', ME]
    ]
  },
  RELAY_SK
);
const modChatMessage = signWith(
  { kind: 9, content: 'about to be moderated away', tags: [['h', 'modchat']] },
  OTHER_SK
);
const modChatKeptMessage = signWith(
  { kind: 9, content: 'this one stays', created_at: 1699999999, tags: [['h', 'modchat']] },
  OTHER_SK
);
const modChatDeletion = signWith(
  {
    kind: 9005,
    created_at: 1700000001,
    tags: [
      ['h', 'modchat'],
      ['e', modChatMessage.id]
    ]
  },
  RELAY_SK
);
// `pinchat`: ME is a 39001 admin, OTHER a member; two messages from OTHER and
// a relay-served kind 39005 pinning the SECOND — the NIP-29 pin tests (pin a
// second message, unpin from the bar). Isolated so the pin bar and the
// pinned-row marker never show up in other groups' assertions.
const metadataEventPin = signWith(
  { kind: 39000, tags: [['d', 'pinchat'], ['name', 'Pin Chat'], ['private']] },
  RELAY_SK
);
const adminsEventPin = signWith(
  {
    kind: 39001,
    tags: [
      ['d', 'pinchat'],
      ['p', ME, 'admin']
    ]
  },
  RELAY_SK
);
const membersEventPin = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'pinchat'],
      ['p', OTHER],
      ['p', ME]
    ]
  },
  RELAY_SK
);
const pinChatFirst = signWith(
  { kind: 9, content: 'first pinnable note', created_at: 1700000001, tags: [['h', 'pinchat']] },
  OTHER_SK
);
const pinChatSecond = signWith(
  {
    kind: 9,
    content: 'rules: https://x.y/z read them',
    created_at: 1700000002,
    tags: [['h', 'pinchat']]
  },
  OTHER_SK
);
const PIN_CHAT_MEETING = `31923:${OTHER}:pinchat-meeting`;
const pinnedEventPin = signWith(
  {
    kind: 39005,
    created_at: 1700000003,
    tags: [
      ['d', 'pinchat'],
      ['e', pinChatSecond.id],
      // an addressable pin set by another client (NIP-29 `a` entry): not a
      // chat message, so the bar does not show it — but every list we
      // publish must carry it on, in its place
      ['a', PIN_CHAT_MEETING]
    ]
  },
  RELAY_SK
);
// `pinviewchat`: the same shape with ME as a PLAIN member — the read-only
// view of a pin list (bar, marker, no pin/unpin affordance).
const metadataEventPinView = signWith(
  { kind: 39000, tags: [['d', 'pinviewchat'], ['name', 'Pin View Chat'], ['private']] },
  RELAY_SK
);
const membersEventPinView = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'pinviewchat'],
      ['p', OTHER],
      ['p', ME]
    ]
  },
  RELAY_SK
);
const pinViewMessage = signWith(
  { kind: 9, content: 'the pinned announcement', tags: [['h', 'pinviewchat']] },
  OTHER_SK
);
const pinnedEventPinView = signWith(
  {
    kind: 39005,
    created_at: 1700000003,
    tags: [
      ['d', 'pinviewchat'],
      ['e', pinViewMessage.id]
    ]
  },
  RELAY_SK
);
// `pincapchat`: ME admin, the relay's 39005 already holds 25 ids — the cap.
const metadataEventPinCap = signWith(
  { kind: 39000, tags: [['d', 'pincapchat'], ['name', 'Pin Cap Chat'], ['private']] },
  RELAY_SK
);
const adminsEventPinCap = signWith(
  {
    kind: 39001,
    tags: [
      ['d', 'pincapchat'],
      ['p', ME, 'admin']
    ]
  },
  RELAY_SK
);
const membersEventPinCap = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'pincapchat'],
      ['p', OTHER]
    ]
  },
  RELAY_SK
);
const pinCapMessage = signWith(
  { kind: 9, content: 'one too many', tags: [['h', 'pincapchat']] },
  OTHER_SK
);
const pinnedEventPinCap = signWith(
  {
    kind: 39005,
    created_at: 1700000003,
    tags: [
      ['d', 'pincapchat'],
      ...Array.from({ length: 25 }, (_, i) => ['e', i.toString(16).padStart(2, '0').repeat(32)])
    ]
  },
  RELAY_SK
);
// `webxdcchat`: a private group with ME as a member, whose single message is
// a webxdc app share — isolated from `beechat`'s shared default subscription
// branch so this fixture's own message doesn't leak into every other test's
// timeline/thread-count assertions. Used only by the export-handoff test.
const metadataEventWebxdc = signWith(
  { kind: 39000, tags: [['d', 'webxdcchat'], ['name', 'Webxdc Chat'], ['private']] },
  RELAY_SK
);
const membersEventWebxdc = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'webxdcchat'],
      ['p', ME]
    ]
  },
  RELAY_SK
);
const webxdcShareEvent = signWith(
  {
    ...buildAppShareTemplate(
      'webxdcchat',
      { url: 'https://blossom.example/pad.xdc', sha256: 'a'.repeat(64), name: 'Pad', iconUrl: '' },
      'session-export-1'
    ),
    created_at: 1700000005
  },
  OTHER_SK
);
// `livetitlechat`: isolated fixture (followup-1) for the live-subscription
// title layer — a session shared here has NO 9450 backfill history at all
// (the fake pool's request() 9450 branch only answers `webxdcStateEvent`'s
// own session id, so this one comes back empty), reproducing gap 1: a
// freshly-shared pad with zero state events yet at open time. The test pushes
// a 9450 event through the mocked live subscription and expects the launch
// card's title to update without a reload.
const metadataEventLiveTitle = signWith(
  { kind: 39000, tags: [['d', 'livetitlechat'], ['name', 'Live Title Chat'], ['private']] },
  RELAY_SK
);
const membersEventLiveTitle = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'livetitlechat'],
      ['p', ME]
    ]
  },
  RELAY_SK
);
const liveTitleShareEvent = signWith(
  {
    ...buildAppShareTemplate(
      'livetitlechat',
      { url: 'https://blossom.example/pad2.xdc', sha256: 'c'.repeat(64), name: 'Pad', iconUrl: '' },
      'session-live-1'
    ),
    created_at: 1700000006
  },
  OTHER_SK
);
// `pollchat`: isolated group with ME on the roster whose timeline carries an
// Armada-shaped kind-1068 poll (h-tagged, option/polltype/alt/relay tags —
// the exact live shape measured on groups.edufeed.org) plus one kind-1018
// vote from OTHER. Isolated from `beechat` so the poll row doesn't leak into
// every other test's timeline assertions.
const metadataEventPoll = signWith(
  { kind: 39000, tags: [['d', 'pollchat'], ['name', 'Poll Chat'], ['private']] },
  RELAY_SK
);
const membersEventPoll = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'pollchat'],
      ['p', ME],
      ['p', OTHER]
    ]
  },
  RELAY_SK
);
// `callchat`: a private group with ME on the roster whose 39000 carries the
// bare `livekit` tag (NIP-29 AV space) — the header's call button fixture.
// Isolated from `beechat`, which must keep proving the button's ABSENCE.
const metadataEventCall = signWith(
  { kind: 39000, tags: [['d', 'callchat'], ['name', 'Call Chat'], ['private'], ['livekit']] },
  RELAY_SK
);
const membersEventCall = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'callchat'],
      ['p', ME]
    ]
  },
  RELAY_SK
);
// `listenchat`: an OPEN AV channel I am not on the roster of (QA round 3
// C6: a non-member got "Anruf starten").
const metadataEventListen = signWith(
  { kind: 39000, tags: [['d', 'listenchat'], ['name', 'Listen Chat'], ['livekit']] },
  RELAY_SK
);
const membersEventListen = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'listenchat'],
      ['p', OTHER]
    ]
  },
  RELAY_SK
);
const pollEvent = signWith(
  {
    kind: 1068,
    content: 'Which day suits?',
    created_at: 1700000100,
    tags: [
      ['h', 'pollchat'],
      ['option', 'opt-a', 'Monday'],
      ['option', 'opt-b', 'Friday'],
      ['polltype', 'singlechoice'],
      ['alt', 'Poll: Which day suits?'],
      ['relay', GROUP_RELAY],
      ['client', 'Armada']
    ]
  },
  OTHER_SK
);
const pollVoteOther = signWith(
  {
    kind: 1018,
    content: '',
    created_at: 1700000110,
    tags: [
      ['e', pollEvent.id],
      ['h', 'pollchat'],
      ['response', 'opt-b']
    ]
  },
  OTHER_SK
);
// `meetchat`: an AV channel (livekit) with ME and OTHER on the roster whose
// timeline carries a scheduled meeting (kind 31923, one group-id h-tag) by
// OTHER, a malformed meeting with TWO h-tags (must not render), and a chat
// message. Isolated so the meeting rows don't leak into other timelines.
const metadataEventMeet = signWith(
  { kind: 39000, tags: [['d', 'meetchat'], ['name', 'Meet Chat'], ['private'], ['livekit']] },
  RELAY_SK
);
const membersEventMeet = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'meetchat'],
      ['p', ME],
      ['p', OTHER]
    ]
  },
  RELAY_SK
);
const meetingEvent = signWith(
  {
    kind: 31923,
    content: 'agenda in the card, not the bubble',
    created_at: 1700000200,
    tags: [
      ['d', 'meeting-1'],
      ['title', 'Elternabend'],
      ['start', '2000000000'],
      ['end', '2000003600'],
      ['h', 'meetchat']
    ]
  },
  OTHER_SK
);
const meetingTwoGroups = signWith(
  {
    kind: 31923,
    content: 'two h tags',
    created_at: 1700000201,
    tags: [
      ['d', 'meeting-2'],
      ['title', 'Doppelt'],
      ['start', '2000000000'],
      ['h', 'meetchat'],
      ['h', 'elsewhere']
    ]
  },
  OTHER_SK
);
const meetChatMessage = signWith(
  { kind: 9, content: 'see you there', created_at: 1700000210, tags: [['h', 'meetchat']] },
  OTHER_SK
);
// `ownmeetchat`: ME has an upcoming meeting here (guest-link listing), and
// one that already ended.
const metadataEventOwnMeet = signWith(
  { kind: 39000, tags: [['d', 'ownmeetchat'], ['name', 'Own Meet'], ['private'], ['livekit']] },
  RELAY_SK
);
const membersEventOwnMeet = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'ownmeetchat'],
      ['p', ME]
    ]
  },
  RELAY_SK
);
const ownMeeting = signWith(
  {
    kind: 31923,
    content: '',
    created_at: 1700000300,
    tags: [
      ['d', 'own-1'],
      ['title', 'Sprechstunde'],
      ['start', '2000000000'],
      ['end', '2000003600'],
      ['h', 'ownmeetchat']
    ]
  },
  MY_SK
);
// Enrichment fixture for the session-title effect (moved from GroupAppsBar
// into GroupChat itself): the latest 9450 state event's `document` tag,
// returned by the fake pool's request() below when it sees the effect's own
// {kinds:[9450], '#i':[...]} shape. Never touches eventStore (the effect
// consumes the request() stream directly), so it doesn't need a real
// signature.
const webxdcStateEvent = {
  id: 'fake-state-1',
  kind: 9450,
  pubkey: OTHER,
  created_at: 1700000006,
  content: '{}',
  tags: [
    ['h', 'webxdcchat'],
    ['i', 'session-export-1'],
    ['document', 'Meeting notes']
  ]
};
// NIP-DC discovery fixture (kind 1063) for WebxdcAppPicker's own REQ
// (pool.request(relays, filters) — a top-level pool call, distinct from
// pool.relay(url).request() above), so the composer-share tests below have a
// pickable row without needing runtimeConfig.webxdc.curatedApps set (it
// defaults to [], so the picker's curated-resolution effect never fires a
// pool.request here).
const discoveredAppEvent = {
  id: 'fake-1063-1',
  kind: 1063,
  pubkey: OTHER,
  created_at: 1700000000,
  content: '',
  tags: [
    ['url', 'https://blossom.example/widget.xdc'],
    ['m', 'application/x-webxdc'],
    ['x', 'b'.repeat(64)],
    ['alt', 'Webxdc app: Widget']
  ]
};
// The two live reply shapes, both hanging off `chatEvent`: the 872-event form
// (a lone `reply` marker pointing at the root) and the 3-event form (the
// conformant root+reply pair). The nested one answers `firstReply`, so a
// resolver that read the `reply` tag as the root would file it under
// `firstReply` and it would never appear in this thread.
const firstReply = signWith(
  {
    kind: 9,
    content: 'first reply',
    created_at: 1700000010,
    tags: [
      ['h', 'beechat'],
      ['e', chatEvent.id, '', 'reply']
    ]
  },
  OTHER_SK
);
// A SECOND top-level message, older than the threaded one, so it sorts first
// in the timeline. Without it the thread's root is also the first message in
// the list, and "find the root by id" and "take the first message" cannot be
// told apart — which is precisely the mistake the panel must not make, since
// thread reads come back created_at-ordered with ties unbroken.
const otherRoot = signWith(
  { kind: 9, content: 'an unrelated message', created_at: 1699999990, tags: [['h', 'beechat']] },
  OTHER_SK
);
// ...and one reply to it, so there are TWO threads. Switching between them
// without closing the panel in between is a path `closeThread` never sees.
const otherReply = signWith(
  {
    kind: 9,
    content: 'a reply over there',
    created_at: 1699999995,
    tags: [
      ['h', 'beechat'],
      ['e', otherRoot.id, '', 'reply']
    ]
  },
  OTHER_SK
);
// A reply-to-a-reply as the SHIPPED writer emits it: one `reply` tag naming
// the message that was clicked, which is `firstReply` — a mid-thread message,
// not the root. These exist on every relay that does not validate ancestry.
const legacyNested = signWith(
  {
    kind: 9,
    content: 'legacy nested reply',
    created_at: 1700000030,
    tags: [
      ['h', 'beechat'],
      ['e', firstReply.id, '', 'reply']
    ]
  },
  OTHER_SK
);
const nestedReply = signWith(
  {
    kind: 9,
    content: 'reply to the reply',
    created_at: 1700000020,
    tags: [
      ['h', 'beechat'],
      ['e', chatEvent.id, '', 'root'],
      ['e', firstReply.id, '', 'reply']
    ]
  },
  OTHER_SK
);

const publishMock = vi.hoisted(() => vi.fn().mockResolvedValue({ ok: true }));
// Shared across every fake relay object so a test can assert the component
// authenticated at all (proactively, not only on an auth-required error).
const authenticateSpy = vi.hoisted(() => vi.fn().mockResolvedValue({ ok: true }));
const requestCalls = vi.hoisted(() => /** @type {any[]} */ ([]));
// Filter arrays handed to pool.relay().subscription() — the room-polls tests
// assert the RELAY-side filters carry 1068/1018, not just the model side (the
// fake serves fixture events regardless of filters, so a forgotten relay
// filter would otherwise pass here and fail live).
const subscriptionCalls = vi.hoisted(() => /** @type {any[][]} */ ([]));
// The viewer's own stored join request, served to the own-9021 filter that
// rides along with the roster REQ (pending-state persistence).
const relayOwn9021 = vi.hoisted(() => ({ value: /** @type {any[]} */ ([]) }));
// Records the REAL Date.now() a 9021 to `openchat` actually landed on the
// relay's `publish` — separate from `publishMock`'s own call history so the
// instant-join test's timing is exact, not derived from event `created_at`
// (whose Math.floor(Date.now()/1000) is only 1-second precise).
const openchatJoinPublishedAt = vi.hoisted(() => ({ ms: /** @type {number | null} */ (null) }));
const relayCalls = vi.hoisted(() => /** @type {string[]} */ ([]));
// `walledchat`: a members-tier group on a relay that gates reads — the live
// finding. Both the roster REQ and the chat subscription reject the FIRST
// attempt auth-required (the shared authenticateOnce retry handles that,
// see the `challenge`/`url` fields added to the fake relay below), then
// reject every attempt AFTER that restricted: authenticated, but not on the
// roster. Two independent counters because the roster (`request`) and the
// chat+reactions (`subscription`) calls are separate pool methods.
const walledChatCalls = vi.hoisted(() => ({ roster: 0, messages: 0 }));
// `rosteronlychat`: the same live-relay refusal sequence (auth-required then
// restricted), but ONLY on the roster REQ — isolates the roster effect's own
// tryAuthRetry wiring from the messages effect's (both are exercised
// together by `walledChatCalls` above; this fixture is the regression test
// for a relay that refuses ONLY the roster REQ, per the coordinator's
// requirement 1).
const rosterOnlyChatCalls = vi.hoisted(() => ({ roster: 0 }));
// The live 9450-title subscription (followup-1) is a real, long-lived RxJS
// Subject rather than a static fixture list — the test drives it by hand
// (`.next(...)`) to prove the map updates without a reload. Populated by the
// fake pool's `subscription()` the moment `livetitlechat`'s effect mounts.
const liveTitleSubjectHolder = vi.hoisted(() => /** @type {{ value: any }} */ ({ value: null }));
// Mutable holder for the relay's NIP-11 document (finding 2's test needs to
// flip auth_required per test) — same pattern as joinedCommunikeyEventsHolder
// below. Defaults to auth-required, matching the badges test's expectation
// ("Sign-in required") and every other test's assumption; reset in the outer
// `beforeEach`.
const relayInfoHolder = vi.hoisted(() => ({
  info: /** @type {any} */ ({
    limitation: { auth_required: true },
    supported_nips: [1, 29, 42],
    software: 'git+https://github.com/fiatjaf/pyramid',
    version: '1.2'
  })
}));

vi.mock('$lib/stores/nostr-infrastructure.svelte', async () => {
  const { EventStore } = await import('applesauce-core');
  await import('applesauce-common'); // registers models, same as the real module
  const {
    of: rxOf,
    NEVER: rxNever,
    merge: rxMerge,
    Observable: rxObservable,
    Subject: rxSubject
  } = await import('rxjs');
  const eventStore = new EventStore();
  // applesauce's default verifier (its own nostr-tools 2.19.4 / @noble 1.3.1)
  // does an `instanceof Uint8Array` that fails CROSS-REALM under jsdom, so
  // EventStore.add would throw for every event here. The fixtures are really
  // signed (see above); skip the store-side re-verification in this env.
  eventStore.verifyEvent = () => true;
  const pool = {
    relay: (/** @type {string} */ url) => {
      relayCalls.push(url);
      return {
        request: (/** @type {any} */ filters) => {
          requestCalls.push(filters);
          // The roster request keys on `#d`; route each fixture group's `#d`
          // to its own metadata/members pair and leave every other pointer
          // (including the kind:0 profile requests, which carry no `#d`) on
          // `beechat`. The real REQ is an ARRAY since the own-9021 filter
          // rides along — normalize and read the `#d` off whichever filter
          // carries one.
          const filterList = Array.isArray(filters) ? filters : [filters];
          // GroupChat's own session-title enrichment effect (moved out of
          // GroupAppsBar): {kinds:[9450], '#h':[...], '#i':[sid], limit:1}.
          // Routed ahead of the `#d` roster branch below since this filter
          // shape carries no `#d` at all.
          if (filterList.some((f) => f?.kinds?.includes(9450))) {
            const sid = filterList.find((f) => f?.['#i'])?.['#i']?.[0];
            return sid === webxdcStateEvent.tags.find((t) => t[0] === 'i')?.[1]
              ? rxOf(webxdcStateEvent)
              : rxOf();
          }
          const d = filterList.find((f) => f?.['#d'])?.['#d']?.[0];
          const own = filterList.some((f) => f?.kinds?.includes(9021)) ? relayOwn9021.value : [];
          if (own.length && d === 'ghostchat') return rxOf(...own);
          // Roster REQ that never answers (gated relay, pre-auth): the join
          // button must not flash at a possible member meanwhile.
          if (d === 'silentchat') return rxNever;
          if (d === 'openchat') {
            // "Joined" flips 1.2s of REAL wall-clock time after the 9021 was
            // actually published — slower than an immediate bump and the
            // 800ms admin-op heal, inside the join-specific 1500ms window —
            // so this exercises THAT follow-up bump, not the immediate one.
            const joined =
              openchatJoinPublishedAt.ms !== null &&
              Date.now() - openchatJoinPublishedAt.ms >= 1200;
            return rxOf(metadataEventOpen, joined ? membersEventOpenJoined : membersEventOpen);
          }
          // hangchat: metadata + a roster I'm not on, then silence forever —
          // the live non-member hang (no CLOSE, no error, no completion).
          if (d === 'hangchat') return rxMerge(rxOf(metadataEventHang, membersEventHang), rxNever);
          if (d === 'adminchat')
            return rxOf(metadataEventAdmin, adminsEventAdmin, membersEventAdmin);
          if (d === 'modchat') return rxOf(metadataEventMod, membersEventMod);
          // The relay bundles its 39005 with the rest of the group's
          // relay-signed addressables on the roster REQ.
          if (d === 'pinchat')
            return rxOf(metadataEventPin, adminsEventPin, membersEventPin, pinnedEventPin);
          if (d === 'pinviewchat')
            return rxOf(metadataEventPinView, membersEventPinView, pinnedEventPinView);
          if (d === 'pincapchat')
            return rxOf(
              metadataEventPinCap,
              adminsEventPinCap,
              membersEventPinCap,
              pinnedEventPinCap
            );
          if (d === 'webxdcchat') return rxOf(metadataEventWebxdc, membersEventWebxdc);
          if (d === 'pollchat') return rxOf(metadataEventPoll, membersEventPoll);
          if (d === 'callchat') return rxOf(metadataEventCall, membersEventCall);
          if (d === 'listenchat') return rxOf(metadataEventListen, membersEventListen);
          if (d === 'meetchat') return rxOf(metadataEventMeet, membersEventMeet);
          if (d === 'ownmeetchat') return rxOf(metadataEventOwnMeet, membersEventOwnMeet);
          if (d === 'livetitlechat') return rxOf(metadataEventLiveTitle, membersEventLiveTitle);
          if (d === 'authchat') return rxOf(metadataEventAuthNoPrivate, membersEventAuthNoPrivate);
          if (d === 'emptychat') return rxOf(metadataEventEmptyRoster, membersEventEmptyRoster);
          // A group whose metadata REQ yields nothing (relay hiccup, race
          // with NIP-42) — the fallback-name test renders this one.
          if (d === 'ghostchat') return rxOf();
          // walledchat: bundled 39000/39001/39002(+9021) REQ, auth-required
          // on the first attempt, restricted on every retry after that.
          if (d === 'walledchat') {
            walledChatCalls.roster++;
            const message =
              walledChatCalls.roster === 1
                ? 'auth-required: please authenticate'
                : "restricted: you're trying to access a private group";
            return new rxObservable((/** @type {any} */ sub) => sub.error(new Error(message)));
          }
          // rosteronlychat: ONLY the roster REQ is ever refused (auth-required
          // then restricted) — the messages/reactions subscription below
          // never errors at all for this id, so the roster's OWN
          // auth-required retry (tryAuthRetry, not the messages effect's) is
          // what has to drive the outcome here.
          if (d === 'rosteronlychat') {
            rosterOnlyChatCalls.roster++;
            const message =
              rosterOnlyChatCalls.roster === 1
                ? 'auth-required: please authenticate'
                : "restricted: you're trying to access a private group";
            return new rxObservable((/** @type {any} */ sub) => sub.error(new Error(message)));
          }
          return rxOf(metadataEvent, membersEvent);
        },
        // keep the subscription open after replay so unsubscribe paths run
        subscription: (/** @type {any} */ filters) => {
          const filterList = Array.isArray(filters) ? filters : [filters];
          subscriptionCalls.push(filterList);
          // GroupChat's own live session-title layer (followup-1): a
          // long-lived {kinds:[9450], '#h':[...]} sub, mounted unconditionally
          // for every channel. Routed ahead of the h-based chat/reactions
          // branches below (same reason the request() 9450 branch is routed
          // first) so it never collides with — or gets counted by — the
          // walledchat/restrictedchat retry-counter fixtures further down,
          // which model the KIND 9/7 messages subscription's own refusals.
          if (filterList.some((/** @type {any} */ f) => f?.kinds?.includes(9450))) {
            const h = filterList[0]?.['#h']?.[0];
            if (h === 'livetitlechat') {
              const subject = new rxSubject();
              liveTitleSubjectHolder.value = subject;
              return subject;
            }
            return rxNever;
          }
          // A private group the active user is NOT a member of: the relay
          // answers the chat REQ with CLOSED restricted (NIP-29) — modelled
          // as an erroring observable, same as applesauce surfaces it.
          const h = filterList[0]?.['#h']?.[0];
          if (h === 'restrictedchat') {
            return new rxObservable((/** @type {any} */ sub) =>
              sub.error(new Error('restricted: not a member'))
            );
          }
          if (h === 'walledchat') {
            // Only the FIRST attempt needs auth (drives the shared retry);
            // the retried read comes back a normal empty stream, unlike the
            // roster's request() above — isolating the assertion to the
            // roster's OWN restricted routing, the actual gap under test
            // (a relay where the chat log settles empty/open rather than
            // restricted is exactly the case a messages-only fix would miss).
            walledChatCalls.messages++;
            if (walledChatCalls.messages === 1) {
              return new rxObservable((/** @type {any} */ sub) =>
                sub.error(new Error('auth-required: please authenticate'))
              );
            }
            return rxNever;
          }
          // rosteronlychat: never answers, never errors — only the roster
          // REQ above ever refuses anything for this id.
          if (h === 'rosteronlychat') return rxNever;
          // hangchat: the chat read hangs exactly like the roster read does.
          if (h === 'hangchat') return rxNever;
          // adminchat: one message from OTHER for the admin-deletion tests.
          if (h === 'adminchat') return rxMerge(rxOf(adminChatMessage, adminChatMessage2), rxNever);
          // modchat: two messages plus a relay-observed 9005 deleting one of
          // them — the incoming-moderation test.
          if (h === 'modchat')
            return rxMerge(rxOf(modChatMessage, modChatKeptMessage, modChatDeletion), rxNever);
          // webxdcchat: isolated timeline holding only the webxdc share.
          if (h === 'webxdcchat') return rxMerge(rxOf(webxdcShareEvent), rxNever);
          if (h === 'pinchat') return rxMerge(rxOf(pinChatFirst, pinChatSecond), rxNever);
          if (h === 'pinviewchat') return rxMerge(rxOf(pinViewMessage), rxNever);
          if (h === 'pincapchat') return rxMerge(rxOf(pinCapMessage), rxNever);
          // pollchat: isolated timeline holding the poll and one vote.
          if (h === 'pollchat') return rxMerge(rxOf(pollEvent, pollVoteOther), rxNever);
          // meetchat: a meeting, a malformed two-group meeting, a message.
          if (h === 'ownmeetchat') return rxMerge(rxOf(ownMeeting), rxNever);
          if (h === 'meetchat')
            return rxMerge(rxOf(meetingEvent, meetingTwoGroups, meetChatMessage), rxNever);
          // livetitlechat: isolated timeline holding only its own webxdc
          // share (session-live-1), with zero 9450 history — see fixture.
          if (h === 'livetitlechat') return rxMerge(rxOf(liveTitleShareEvent), rxNever);
          return rxMerge(
            rxOf(otherRoot, otherReply, chatEvent, firstReply, nestedReply, legacyNested),
            rxNever
          );
        },
        publish: (/** @type {any} */ event) => {
          if (
            event?.kind === 9021 &&
            event.tags?.some((/** @type {string[]} */ t) => t[0] === 'h' && t[1] === 'openchat')
          ) {
            openchatJoinPublishedAt.ms = Date.now();
          }
          return publishMock(event);
        },
        authenticate: authenticateSpy,
        // authenticateOnce (relay-auth.js) needs a challenge to answer and a
        // `url` to key its per-relay attempt cache — both real applesauce
        // Relay exposes; a fake without them resolves 'no challenge' and the
        // walledchat retry would never fire.
        url,
        challenge: 'test-challenge',
        authenticated: false,
        // The header's badges (and the disclosure line's auth cap) read the
        // relay's NIP-11 document. A fake relay without it is not a relay:
        // applesauce's Relay always exposes this, and leaving it out only
        // hides the wiring from the test.
        information$: rxOf(relayInfoHolder.info)
      };
    },
    group: () => ({ request: () => rxOf() }),
    // WebxdcAppPicker's discovery REQ (pool.request(relays, filters), a
    // DIFFERENT call shape from pool.relay(url).request(filters) above): one
    // fixture kind-1063 NIP-DC app so the composer-share tests below have a
    // row to click.
    request: () => rxOf(discoveredAppEvent)
  };
  return { eventStore, pool };
});

// Real signing so eventStore.add() accepts what the component publishes.
const signEvent = vi.fn(async (/** @type {any} */ template) => {
  const { pubkey: _drop, ...rest } = template;
  return finalizeEvent({ ...rest }, MY_SK);
});
// Holder so the anonymous-viewer spec can null this out — every other test
// keeps the default logged-in ME; reset in the outer `beforeEach` below.
const activeUserHolder = vi.hoisted(() => ({
  current: /** @type {{pubkey: string, signer: any} | null} */ (null)
}));
vi.mock('$lib/stores/accounts.svelte', () => ({
  useActiveUser: () => () => activeUserHolder.current,
  // Only reached by useJoinedCommunikeyEvents' underlying
  // useJoinedCommunitiesList hook (mounted at GroupChat init for the
  // post-delete cascade). No community is joined in this fixture, so
  // getAccountForPubkey is never actually called.
  manager: {
    active: null,
    active$: { subscribe: () => ({ unsubscribe: () => {} }) },
    getAccountForPubkey: () => undefined
  }
}));
vi.mock('$lib/stores/profile-map.svelte.js', () => ({
  useProfileMap: () => () => new Map()
}));
vi.mock('$lib/agents/agent-records.svelte.js', () => ({
  useAgentRecords: () => () => new Map()
}));
vi.mock('$lib/agents/agent-presence.svelte.js', () => ({
  useAgentPresence: () => () => new Map()
}));
// GroupChat calls useJoinedCommunikeyEvents() directly (not just through the
// post-delete cascade's useJoinedCommunitiesList chain) to resolve the
// disclosure line's linked-community access. Stubbed at this seam — the
// exact hook GroupChat imports — rather than the manager/addressLoader chain
// underneath it, so a test can hand it a kind:10222 fixture without wiring up
// a whole fake follow-set/relay round trip. Holder object so individual
// tests can override the (usually empty) list; reset in the outer
// `beforeEach` below.
const joinedCommunikeyEventsHolder = vi.hoisted(() => ({ events: /** @type {any[]} */ ([]) }));
vi.mock('$lib/helpers/joined-communikey-events.svelte.js', () => ({
  useJoinedCommunikeyEvents: () => () => joinedCommunikeyEventsHolder.events
}));
vi.mock('$lib/helpers/toast', () => ({ showToast: vi.fn() }));
// Leaving the community ROOT also unfollows the community (kind 30000
// follow set) through the real helper — mocked here, community.test.js
// covers its guarded follow-set write.
const leaveCommunityMock = vi.hoisted(() => vi.fn(async () => ({ success: true })));
vi.mock('$lib/helpers/community.js', async (importOriginal) => ({
  .../** @type {object} */ (await importOriginal()),
  leaveCommunity: leaveCommunityMock
}));
vi.mock('$app/paths', () => ({ resolve: (/** @type {string} */ path) => path }));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
const publishOptimisticMock = vi.hoisted(() => vi.fn());
vi.mock('$lib/services/publish-service.js', () => ({
  publishEventOptimistic: publishOptimisticMock
}));
// Blossom upload for chat attachments — the network is out of scope here;
// chat-attachment-upload.test.js covers the real helper.
const uploadChatAttachmentMock = vi.hoisted(() =>
  vi.fn(async (/** @type {File} */ file) => ({
    url: 'https://blossom.example/' + 'd'.repeat(64) + '.pdf',
    type: file.type || 'application/octet-stream',
    sha256: 'd'.repeat(64),
    size: file.size,
    name: file.name
  }))
);
vi.mock('$lib/helpers/chat-attachment-upload.js', () => ({
  uploadChatAttachment: uploadChatAttachmentMock
}));
vi.mock('$lib/helpers/message-utils.js', async () => {
  const actual = /** @type {any} */ (await vi.importActual('$lib/helpers/message-utils.js'));
  return { ...actual, formatMessageTimestamp: () => '12:00' };
});

function Stub() {}
vi.mock(
  '$lib/components/shared/NostrContentRenderer.svelte',
  () => import('./fixtures/NostrContentStub.svelte')
);
vi.mock('$lib/components/shared/LinkPreviewList.svelte', () => ({ default: Stub }));
vi.mock('$lib/components/shared/ProfileAvatar.svelte', () => ({ default: Stub }));
// The app picker lists relay-discovered apps only behind the per-user
// "show all apps" setting (curated WEBXDC_APPS are the default); these tests
// pick a discovered row, so switch it on.
vi.mock('$lib/stores/app-settings.svelte.js', async (importOriginal) => {
  const actual = /** @type {any} */ (await importOriginal());
  return { ...actual, appSettings: { ...actual.appSettings, webxdcShowAllApps: true } };
});
vi.mock('$lib/components/icons', () => ({
  ReplyIcon: Stub,
  PinIcon: Stub,
  ChevronDownIcon: Stub,
  ChevronUpIcon: Stub,
  CloseIcon: Stub,
  PeopleIcon: Stub,
  MoreIcon: Stub,
  TrashIcon: Stub,
  CheckIcon: Stub,
  LinkIcon: Stub,
  PollIcon: Stub,
  SmilePlusIcon: Stub,
  MeetIcon: Stub,
  SettingsIcon: Stub,
  ChevronLeftIcon: Stub
}));
// NIP-29 AV: the call store and the 39004 presence hook are stubbed at the
// seams GroupChat imports — the token round-trip and the relay-key-pinned
// subscription have their own unit tests (group-call.svelte.test.js,
// call-presence.svelte.test.js). Holders so a test can put the chat "in a
// call" or seed a participant count; reset in the outer beforeEach.
const groupCallHolder = vi.hoisted(() => ({
  state:
    /** @type {{activeKey: string | null, phase: 'idle' | 'requesting' | 'ready' | 'error' | 'ended', error: Error | null, endReason?: 'removed' | 'dropped' | null, serverUrl: string | null, token: string | null, stageHidden?: boolean, chatBeside?: boolean, connected?: boolean}} */ ({
      activeKey: null,
      phase: 'idle',
      error: null,
      serverUrl: null,
      token: null,
      stageHidden: false
    }),
  participants: /** @type {string[]} */ ([])
}));
const callViewMocks = vi.hoisted(() => ({
  showCallStage: vi.fn(),
  hideCallStage: vi.fn(),
  unregister: vi.fn(),
  registerCallStageView: vi.fn(),
  toggleChatBeside: vi.fn()
}));
// The pop-out window (Document PiP) is a seam too: call-popout.svelte.test.js.
const popoutHolder = vi.hoisted(() => ({
  supported: false,
  open: false,
  popOutCall: vi.fn(async (/** @type {any} */ _view) => {}),
  popInCall: vi.fn()
}));
vi.mock('$lib/groups/call-popout.svelte.js', () => ({
  canPopOutCall: () => popoutHolder.supported,
  getCallPopoutState: () => ({
    get open() {
      return popoutHolder.open;
    }
  }),
  popOutCall: (/** @type {any} */ view) => popoutHolder.popOutCall(view),
  popInCall: () => popoutHolder.popInCall()
}));
const joinGroupCallMock = vi.hoisted(() =>
  vi.fn(
    async (/** @type {any} */ _pointer, /** @type {any} */ _user, /** @type {any} */ _view) => {}
  )
);
const leaveGroupCallMock = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('$lib/groups/group-call.svelte.js', () => ({
  getGroupCallState: () => ({
    get activeKey() {
      return groupCallHolder.state.activeKey;
    },
    get phase() {
      return groupCallHolder.state.phase;
    },
    get error() {
      return groupCallHolder.state.error;
    },
    get endReason() {
      return groupCallHolder.state.endReason ?? null;
    },
    get serverUrl() {
      return groupCallHolder.state.serverUrl;
    },
    get token() {
      return groupCallHolder.state.token;
    },
    get stageHidden() {
      return groupCallHolder.state.stageHidden ?? false;
    },
    get connected() {
      return groupCallHolder.state.connected ?? false;
    },
    get chatBeside() {
      return groupCallHolder.state.chatBeside ?? false;
    },
    isActiveFor: (/** @type {{id: string, relay: string}} */ pointer) =>
      groupCallHolder.state.activeKey === `${pointer.id}@${pointer.relay}`
  }),
  joinGroupCall: (/** @type {any} */ pointer, /** @type {any} */ user, /** @type {any} */ view) =>
    joinGroupCallMock(pointer, user, view),
  // Task M6: every join path goes through the confirm wrapper, not the raw
  // join, so GroupChat's startCall() calls this one — same spy underneath,
  // since this file's tests assert on `joinGroupCallMock` and the confirm
  // gate itself is covered by group-call.svelte.test.js.
  joinGroupCallWithConfirm: (
    /** @type {any} */ pointer,
    /** @type {any} */ user,
    /** @type {any} */ view
  ) => joinGroupCallMock(pointer, user, view),
  leaveGroupCall: () => leaveGroupCallMock(),
  leaveGroupCallWithConfirm: () => leaveGroupCallMock(),
  showCallStage: () => callViewMocks.showCallStage(),
  hideCallStage: () => callViewMocks.hideCallStage(),
  toggleChatBeside: () => callViewMocks.toggleChatBeside(),
  registerCallStageView: () => {
    callViewMocks.registerCallStageView();
    return callViewMocks.unregister;
  },
  callErrorMessage: () => 'call failed'
}));
// Guest-link discovery probe (own tests: call-passes.test.js).
const probeCallPassSupport = vi.hoisted(() =>
  vi.fn(async (/** @type {string} */ _relay, /** @type {string} */ _id) => false)
);
const listCallPassesMock = vi.hoisted(() =>
  vi.fn(async (/** @type {any[]} */ ..._args) => /** @type {any[]} */ ([]))
);
vi.mock('$lib/groups/call-passes.js', async (importOriginal) => ({
  .../** @type {any} */ (await importOriginal()),
  probeCallPassSupport: (/** @type {string} */ relay, /** @type {string} */ id) =>
    probeCallPassSupport(relay, id),
  listCallPasses: (/** @type {any[]} */ ...a) => listCallPassesMock(...a)
}));
// The relay's AV capability probe and the admin's "Start call" 9002 are
// seams too (their own tests: groups-livekit.test.js, enable-group-calls.test.js).
const avProbe = vi.hoisted(() => ({ supported: false }));
vi.mock('$lib/groups/livekit.js', async (importOriginal) => ({
  .../** @type {any} */ (await importOriginal()),
  probeRelayAvSupport: async () => avProbe.supported
}));
const enableGroupCallsMock = vi.hoisted(() =>
  vi.fn(async (/** @type {any} */ _pointer, /** @type {any} */ _user) => {})
);
vi.mock('$lib/groups/enable-group-calls.js', () => ({
  enableGroupCalls: (/** @type {any} */ pointer, /** @type {any} */ user) =>
    enableGroupCallsMock(pointer, user)
}));
// The breakout store (own tests: breakout.svelte.test.js): the chat reads
// whether the seat sits in a room of this channel's call, and the ended view
// offers the way back into the room or home.
const breakoutHolder = vi.hoisted(() => ({
  state: /** @type {{session: any, currentRoom: any}} */ ({ session: null, currentRoom: null }),
  rejoinRoom: vi.fn(async () => {}),
  returnToMain: vi.fn(async () => {})
}));
vi.mock('$lib/groups/breakout.svelte.js', () => ({
  getBreakoutState: () => ({
    get session() {
      return breakoutHolder.state.session;
    },
    get currentRoom() {
      return breakoutHolder.state.currentRoom;
    }
  }),
  rejoinRoom: () => breakoutHolder.rejoinRoom(),
  returnToMain: () => breakoutHolder.returnToMain()
}));
vi.mock('$lib/groups/call-presence.svelte.js', () => ({
  useCallPresence: () => () => ({ participants: groupCallHolder.participants, answered: true })
}));
vi.mock(
  '$lib/components/groups/MeetingCard.svelte',
  () => import('./fixtures/MeetingCardStub.svelte')
);
vi.mock(
  '$lib/components/groups/MeetingBar.svelte',
  () => import('./fixtures/MeetingBarStub.svelte')
);
vi.mock(
  '$lib/components/groups/call/GroupCallStage.svelte',
  () => import('./fixtures/GroupCallStageStub.svelte')
);
// Its own test (CallChatPanel.test.js) covers rendering/sending; the real
// file imports livekit-connection.svelte.js (and transitively
// livekit-client), which this test's module graph doesn't otherwise need.
vi.mock(
  '$lib/components/groups/call/CallChatPanel.svelte',
  () => import('./fixtures/CallChatPanelStub.svelte')
);
// The members modal embeds the contact search; its autocomplete machinery is
// out of scope here (GroupMembersModal.test.js covers it via the same stub).
vi.mock(
  '$lib/components/shared/ContactSearchInput.svelte',
  () => import('./fixtures/ContactSearchInputStub.svelte')
);
vi.mock(
  '$lib/components/reactions/ReactionChips.svelte',
  () => import('./fixtures/ReactionChipsStub.svelte')
);
// The real GroupAppStage would pull in createGroupSync's relay backfill and
// WebxdcPlayer's sandbox iframe — both irrelevant to what's under test here
// (GroupChat's OWN onShareText → export-dialog → create-route wiring). See
// the stub for the (deliberately narrow) surface it exposes.
vi.mock(
  '$lib/components/groups/GroupAppStage.svelte',
  () => import('./fixtures/GroupAppStageStub.svelte')
);

vi.mock('$lib/paraglide/messages', () => ({
  groups_join: () => 'Join',
  groups_restricted_note: () => 'Only members can read and write in this channel.',
  groups_leave_channel: () => 'Leave channel',
  groups_leave_confirm_title: () => 'Really leave this channel?',
  groups_leave_confirm_body_open: () => 'You can join again later.',
  groups_leave_confirm_body_closed: () => 'Rejoining needs approval.',
  groups_leave_community: () => 'Leave community',
  groups_leave_community_confirm_title: () => 'Really leave this community?',
  groups_leave_community_confirm_body: () =>
    "You won't be a member any more, you also leave all of the community's channels, and it disappears from your list.",
  groups_breadcrumb_channels: () => 'Channels',
  groups_breadcrumb_channels_aria: () => 'Back to the channel list',
  groups_more_menu: () => 'More',
  groups_list_remove: () => 'Remove from my list',
  groups_list_remove_hint: () => 'The channel stays, you stay a member.',
  groups_list_removed: () => 'Removed from your list',
  groups_list_add: () => 'Add to my groups',
  groups_list_add_hint: () =>
    'You are already a member. The channel then also shows in other Nostr apps.',
  groups_list_added: () => 'Added to your list',
  groups_list_update_failed: () => 'Your list could not be updated',
  groups_join_sent: () => 'Join request sent',
  groups_join_joined: () => 'You joined the channel',
  common_login: () => 'Log in',
  groups_join_already: () => 'You are already a member.',
  groups_composer_join_note: () => 'Join to write here.',
  community_join_request: () => 'Request to join',
  community_join_pending: () => 'Request sent — waiting for approval.',
  groups_leave_sent: () => 'Leave request sent',
  groups_join_failed: () => 'Request failed',
  groups_send_failed: () => 'Message could not be sent',
  groups_react_failed: () => 'Reaction could not be sent',
  groups_join_required: () => 'Join this group first',
  groups_call_leave: () => 'Leave call',
  groups_call_popped_out: () => 'The call is open in its own window.',
  groups_call_bring_back: () => 'Bring back',
  groups_settings_title: () => 'Group settings',
  groups_call_requesting: () => 'Requesting access…',
  groups_call_retry: () => 'Try again',
  groups_call_ended_removed: () => 'You were removed from the call.',
  groups_call_ended_dropped: () => 'The connection to the call was lost.',
  groups_call_rejoin: () => 'Rejoin',
  groups_call_ended_back_to_room: () => 'Back into the room',
  groups_call_ended_to_main: () => 'To the main room',
  groups_call_resume_title: () => 'You were in this call.',
  groups_call_in_other_tab: () => 'You are in this call in another tab',
  groups_call_join_here_anyway: () => 'Join here anyway',
  groups_call_resume: () => 'Back into the call',
  common_close: () => 'Close',
  groups_call_start: () => 'Start call',
  groups_call_start_login: () => 'Log in to start a call',
  groups_call_anon_running: () => 'A call is running. Log in, or ask for a guest link.',
  groups_call_you_are_in: () => "You're in the call",
  groups_call_start_error: () => 'Calls could not be turned on',
  groups_call_return: () => 'Show call',
  groups_call_listen_in: (/** @type {{ count: number }} */ { count }) => `Listen in (${count})`,
  groups_call_join_running: (/** @type {{ count: number }} */ { count }) =>
    `Join the running call (${count})`,
  groups_call_chat_tab: () => 'Anruf-Chat',
  groups_call_chat_tabs_close: () => 'Close the chat column',
  groups_call_chat_channel_tab: () => 'Kanal',
  groups_call_chat_unread: () => 'New messages in the call chat',
  groups_call_channel_unread: () => 'New messages in the channel',
  groups_auth_required: () => 'auth required',
  groups_reply: () => 'Reply',
  chat_select_message: () => 'Select',
  chat_selected_count: (/** @type {{ count: number }} */ { count }) => `${count} selected`,
  groups_messages_delete_confirm_title: (/** @type {{ count: number }} */ { count }) =>
    `Delete ${count} messages?`,
  groups_messages_delete_confirm_body: () =>
    'The messages are removed from the channel for everyone.',
  common_copy: () => 'Copy',
  common_delete: () => 'Delete',
  toast_copied: () => 'Copied',
  groups_message_delete: () => 'Delete message',
  groups_message_delete_confirm_title: () => 'Delete this message?',
  groups_message_delete_confirm_body: () => 'The message is removed from the channel for everyone.',
  groups_message_delete_confirm_action: () => 'Delete',
  groups_message_delete_failed: () => 'Message could not be deleted',
  groups_message_pin: () => 'Pin message',
  groups_message_unpin: () => 'Unpin message',
  groups_message_pinned: () => 'Pinned',
  groups_pin_failed: () => 'The relay refused the pin change',
  groups_pin_limit: (/** @type {{ max: number }} */ { max }) =>
    `At most ${max} pinned messages per channel. Unpin one first.`,
  groups_pinned_bar_label: () => 'Pinned messages',
  groups_pinned_count: (/** @type {{ count: number }} */ { count }) => `${count} pinned`,
  groups_pinned_show: () => 'Show all pinned messages',
  groups_pinned_hide: () => 'Hide the pinned messages',
  groups_pinned_missing: () => 'Message not loaded',
  groups_pinned_jump: () => 'Go to message',
  groups_input_placeholder: (/** @type {{ name: string }} */ { name }) => `Message ${name}`,
  groups_badge_members_only: () => 'Members only',
  groups_badge_invite_only: () => 'Invite only',
  groups_badge_auth_required: () => 'Sign-in required',
  groups_badge_nip29: () => 'NIP-29',
  chat_copy_message_link: () => 'Copy message link',
  chat_message_link_copied: () => 'Message link copied',
  groups_copy_link: () => 'Copy channel link',
  groups_mute_channel: () => 'Mute channel',
  chat_emoji_button: () => 'Emoji',
  chat_new_messages: () => 'New messages',
  groups_unmute_channel: () => 'Unmute channel',
  groups_link_copied: () => 'Channel link copied',
  chat_attach_file: () => 'Attach file',
  chat_attach_error_too_large: (/** @type {{ size: number }} */ { size }) =>
    `File is too large (max ${size}MB)`,
  chat_attach_error_upload_failed: () => 'Upload failed. Please try again.',
  chat_thread_title: () => 'Thread',
  chat_thread_expand: () => 'Expand',
  chat_thread_collapse: () => 'Collapse',
  chat_thread_close: () => 'Close thread',
  chat_thread_reply_one: () => '1 reply',
  chat_thread_reply_many: (/** @type {{ count: number }} */ { count }) => `${count} replies`,
  chat_thread_reply_placeholder: () => 'Reply in thread',
  disclosure_world: () => 'Anyone on the network can read along — even without an account.',
  disclosure_members: (/** @type {{ count: number }} */ { count }) =>
    `Readable by all ${count} members.`,
  disclosure_invited: (/** @type {{ count: number }} */ { count }) =>
    `Readable by ${count} selected members.`,
  webxdc_apps_bar_title: () => 'Apps in this channel',
  webxdc_apps_button: () => 'Apps',
  webxdc_launch: () => 'Starten',
  webxdc_session_launch: () => 'Open app',
  webxdc_session_shared_app: () => 'Shared app',
  webxdc_apps_pick_title: () => 'Share an app',
  webxdc_apps_featured: () => 'Recommended',
  webxdc_apps_discovered: () => 'More apps',
  webxdc_apps_none: () => 'No published apps found',
  webxdc_apps_share_failed: (/** @type {{ reason: string }} */ { reason }) =>
    `Could not share the app: ${reason}`,
  poll_type_single: () => 'Single choice',
  poll_type_multiple: () => 'Multiple choice',
  poll_voter_count_one: () => '1 voter',
  poll_voter_count_other: (/** @type {{ count: number }} */ { count }) => `${count} voters`,
  poll_you_voted: () => 'You voted',
  poll_closed: () => 'Poll closed',
  poll_ends_at: (/** @type {{ date: string }} */ { date }) => `Ends ${date}`,
  poll_cast_vote: () => 'Cast vote',
  poll_show_results: () => 'Show results without voting',
  poll_back_to_vote: () => 'Back to vote',
  poll_change_vote: () => 'Change vote',
  poll_change_vote_cancel: () => 'Keep my vote',
  poll_login_to_vote: () => 'Log in to vote',
  groups_poll_button: () => 'Create poll',
  groups_poll_title: () => 'New poll',
  groups_poll_question_placeholder: () => 'Ask a question…',
  groups_poll_option_placeholder: (/** @type {{ number: number }} */ { number }) =>
    `Option ${number}`,
  groups_poll_add_option: () => 'Add option',
  groups_poll_multiple: () => 'Allow multiple answers',
  groups_poll_duration: () => 'Poll duration',
  groups_poll_duration_none: () => 'No end',
  groups_poll_duration_days: (/** @type {{ count: number }} */ { count }) => `${count} days`,
  groups_poll_create: () => 'Create poll',
  webxdc_export_title: () => 'Publish export',
  webxdc_export_as_article: () => 'As article',
  webxdc_export_as_wiki: () => 'As wiki page',
  webxdc_export_cancel: () => 'Cancel',
  webxdc_close: () => 'Close',
  // GroupMembersModal keys (the header's members button opens it in-place)
  groups_members_title: () => 'Members',
  groups_members_admins_heading: () => 'Admins',
  groups_members_publishers_heading: () => 'Publishers',
  groups_members_members_heading: () => 'Members',
  groups_members_add_placeholder: () => 'Add member by name or npub',
  groups_members_add_direct_action: () => 'Add directly',
  groups_members_promote: () => 'Make admin',
  groups_members_demote: () => 'Remove admin',
  groups_members_grant_publisher: () => 'Allow publishing',
  groups_members_revoke_publisher: () => 'Revoke publishing',
  groups_members_assign_role: () => 'Assign role',
  groups_members_assign_role_open: () => 'Assign role…',
  groups_members_assign_role_title: () => 'Assign role',
  groups_members_assign_role_body: () => 'Pick or type a role',
  groups_members_role_placeholder: () => 'Role',
  groups_members_remove: () => 'Remove',
  groups_members_remove_confirm_title: () => 'Remove member?',
  groups_members_remove_confirm_body: () => 'Really remove?',
  groups_members_row_menu: () => 'Member actions',
  groups_members_self_badge: () => 'You',
  groups_members_empty: () => 'No members yet',
  groups_members_action_failed: () => 'Action failed',
  group_invite_dm_action: () => 'Invite via DM',
  group_invite_dm_hint: () => 'The person receives a DM with a single-use invite link.',
  group_invite_dm_sent: () => 'Invite sent',
  group_invite_dm_failed: () => 'Invite failed',
  group_invite_dm_failed_after_mint: () => 'Invite minted but DM failed',
  common_cancel: () => 'Cancel',
  groups_meeting_schedule: () => 'Schedule a meeting',
  groups_pending_meeting: (/** @type {any} */ p) => `Termi draft: ${p.title}`,
  groups_pending_meeting_plan: () => 'Plan here',
  groups_pending_meeting_discard: () => 'Discard',
  meeting_card_label: () => 'Meeting',
  groups_role_admin: () => 'Admin',
  groups_role_king: () => 'Owner',
  groups_role_moderator: () => 'Moderator',
  groups_role_publisher: () => 'Publisher'
}));

const { default: GroupChat } = await import('$lib/components/groups/GroupChat.svelte');
// Warm the lazily imported call-chat panel (its stub) once up front: its
// first transform under a parallel run took longer than any findBy timeout,
// so the first call-chat test failed only when other files ran alongside.
await import('$lib/components/groups/call/CallChatPanel.svelte');

const pointer = { relay: GROUP_RELAY, id: 'beechat' };

describe('GroupChat', () => {
  beforeEach(() => {
    publishMock.mockClear();
    publishOptimisticMock.mockClear();
    uploadChatAttachmentMock.mockClear();
    signEvent.mockClear();
    authenticateSpy.mockClear();
    vi.mocked(goto).mockClear();
    activeUserHolder.current = { pubkey: ME, signer: { signEvent } };
    relayCalls.length = 0;
    requestCalls.length = 0;
    subscriptionCalls.length = 0;
    relayOwn9021.value = [];
    openchatJoinPublishedAt.ms = null;
    walledChatCalls.roster = 0;
    walledChatCalls.messages = 0;
    rosterOnlyChatCalls.roster = 0;
    __resetAuthAttempts();
    joinedCommunikeyEventsHolder.events = [];
    groupCallHolder.state = {
      stageHidden: false,
      activeKey: null,
      phase: 'idle',
      error: null,
      serverUrl: null,
      token: null
    };
    groupCallHolder.participants = [];
    joinGroupCallMock.mockClear();
    leaveGroupCallMock.mockClear();
    for (const fn of Object.values(callViewMocks)) fn.mockClear();
    popoutHolder.supported = false;
    popoutHolder.open = false;
    popoutHolder.popOutCall.mockClear();
    popoutHolder.popInCall.mockClear();
    avProbe.supported = false;
    enableGroupCallsMock.mockReset();
    enableGroupCallsMock.mockResolvedValue(undefined);
    relayInfoHolder.info = {
      limitation: { auth_required: true },
      supported_nips: [1, 29, 42],
      software: 'git+https://github.com/fiatjaf/pyramid',
      version: '1.2'
    };
  });

  it('renders relay-served metadata and chat messages through the real event store', async () => {
    const { container } = render(GroupChat, { props: { pointer } });

    await waitFor(() => {
      expect(screen.getByTestId('group-name').textContent).toContain('Bee Chat');
    });
    await waitFor(() => {
      const contents = [...container.querySelectorAll('[data-testid="ncr-content"]')].map(
        (el) => el.textContent
      );
      expect(contents).toContain('hello from armada');
    });
    expect(relayCalls.every((url) => url === GROUP_RELAY)).toBe(true);
  });

  // The embedded community pane knows the channel's name from the 10222's
  // group pointer tag; when the relay's kind:39000 does not arrive (races
  // the NIP-42 handshake on gated hosts — laoc, 2026-08-19: the header read
  // 'ce023508cb82bd3f' instead of 'willkommen'), that name must win over
  // the cryptic id.
  it('falls back to the given name, not the group id, while metadata is missing', async () => {
    render(GroupChat, {
      props: { pointer: { relay: GROUP_RELAY, id: 'ghostchat' }, fallbackName: 'willkommen' }
    });
    await waitFor(() => {
      expect(screen.getByTestId('group-name').textContent).toContain('willkommen');
    });
    expect(screen.getByTestId('group-name').textContent).not.toContain('ghostchat');
  });

  // NIP-29: only members read/write a private group — the relay refuses the
  // chat REQ with CLOSED restricted. That must become a visible state, not
  // an empty chat with a live composer whose sends silently vanish
  // (laoc, 2026-08-19).
  it('a restricted refusal hides the composer behind a members-only notice', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'restrictedchat' } } });
    await waitFor(() => {
      expect(screen.getByTestId('group-restricted-note')).toBeTruthy();
    });
    expect(screen.queryByTestId('group-chat-input')).toBeNull();
  });

  // The live finding: a non-member on a relay that gates every read hits
  // auth-required FIRST, then restricted on the retry — the retried
  // rejection has to land in the same members-only state as an immediate
  // one, AND still offer a way in (the relay accepts pending 9021s to a
  // closed group even while reads stay restricted).
  it('a restricted refusal on the post-auth retry still shows the notice and a join affordance', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'walledchat' } } });

    const note = await screen.findByTestId('group-restricted-note');
    expect(note.textContent).toContain('Only members can read and write in this channel.');
    expect(note.textContent).toContain('Request to join');
    expect(screen.queryByTestId('group-chat-input')).toBeNull();
    // Both bundled REQs actually retried post-auth, not just answered once.
    expect(walledChatCalls.roster).toBeGreaterThanOrEqual(2);
  });

  it('clicking the join affordance in the restricted notice sends the 9021 and flips to pending', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'walledchat' } } });
    const note = await screen.findByTestId('group-restricted-note');

    await fireEvent.click(within(note).getByRole('button', { name: 'Request to join' }));

    await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
    const joinEvent = publishMock.mock.calls[0][0];
    expect(joinEvent.kind).toBe(9021);
    expect(joinEvent.tags).toContainEqual(['h', 'walledchat']);

    await waitFor(() => {
      expect(screen.getByTestId('group-restricted-note').textContent).toContain(
        'Request sent — waiting for approval.'
      );
    });
    expect(
      within(screen.getByTestId('group-restricted-note')).queryByRole('button', {
        name: 'Request to join'
      })
    ).toBeNull();
  });

  // While the roster read is still in flight (no answer, no error — the
  // relay just never closes the REQ), a non-member must never see a live,
  // enabled input: sends into it would be silently rejected the moment the
  // relay actually answers.
  it('shows no enabled composer while the roster has not answered', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'silentchat' } } });
    await new Promise((r) => setTimeout(r, 50));

    const input = /** @type {HTMLInputElement | null} */ (screen.queryByTestId('group-chat-input'));
    expect(input === null || input.getAttribute('aria-disabled') === 'true').toBe(true);
  });

  // The live hang (laoc, 2026-08-19, four reproductions on
  // groups.edufeed.org): an AUTHENTICATED non-member of a members-tier
  // channel. The roster REQ answers with metadata and a roster I'm not on and
  // then never terminates — no CLOSE `restricted`, no error, no completion —
  // so every "the relay told us something" path stays cold and the composer
  // sat greyed out forever with no notice and no way in. Real timers on
  // purpose (this file takes that tradeoff elsewhere too, see the
  // slower-relay join test): the floor is a wall-clock deadline.
  it('answers a roster REQ that never terminates, and offers the join instead of a dead composer', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'hangchat' } } });
    await screen.findByTestId('group-name');
    // Before the floor elapses nothing is claimed: no join bar yet, and the
    // composer — if rendered at all — is disabled.
    expect(screen.queryByTestId('group-join-bar')).toBeNull();
    const earlyInput = /** @type {HTMLInputElement | null} */ (
      screen.queryByTestId('group-chat-input')
    );
    expect(earlyInput === null || earlyInput.getAttribute('aria-disabled') === 'true').toBe(true);

    const bar = await waitFor(() => screen.getByTestId('group-join-bar'), {
      timeout: 10000,
      interval: 100
    });
    expect(within(bar).getByTestId('group-join-bar-button').textContent).toContain(
      'Request to join'
    );
    // Still no enabled composer, and no members-only notice either: silence
    // is not proof of restriction, so the softer join bar is what shows.
    expect(screen.queryByTestId('group-chat-input')).toBeNull();
    expect(screen.queryByTestId('group-restricted-note')).toBeNull();
  }, 20000);

  // Regression for the coordinator's live-relay finding: a relay that
  // refuses ONLY the roster REQ (auth-required, then restricted on the
  // retry) — the messages/reactions subscription never errors at all — must
  // still reach the members-only notice. Before the roster effect's own
  // tryAuthRetry wiring, this refusal was silently absorbed by the roster's
  // unconditional `rosterAnswered = true` and never routed anywhere else.
  // Live finding (laoc 2026-08-20, edufeed on raum-1): a private channel's
  // roster REQ is NOT closed auth-required — pyramid silently OMITS the 39002
  // members list and EOSEs clean. So a real member, waiting for a reactive
  // auth-required that never comes on the roster, read as a non-member (empty
  // roster + "request to join", no messages) even though authenticating once
  // served the whole roster + history. GroupChat now authenticates PROACTIVELY
  // on open, not only in reaction to an error. `beechat` (ME is a member, no
  // auth-required anywhere) would never have triggered auth reactively.
  it('authenticates the groups relay proactively on open, without waiting for an auth-required error', async () => {
    render(GroupChat, { props: { pointer } }); // beechat: ME is a member; nothing errors auth-required
    await screen.findByTestId('group-name');
    await waitFor(() => expect(authenticateSpy).toHaveBeenCalled());
  });

  it('a roster-only auth-required-then-restricted refusal still reaches the members-only notice', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'rosteronlychat' } } });

    const note = await screen.findByTestId('group-restricted-note');
    expect(note.textContent).toContain('Only members can read and write in this channel.');
    expect(screen.queryByTestId('group-chat-input')).toBeNull();
    // The roster genuinely retried post-auth, not just answered once.
    expect(rosterOnlyChatCalls.roster).toBeGreaterThanOrEqual(2);
  });

  // Live finding: an anonymous viewer (no active user — so no signer to
  // ever authenticate with) of a private group. Measured against the real
  // groups.edufeed.org relay: the messages REQ's `auth-required` CLOSE never
  // resolves to next/error/complete without a NIP-42 response, so the
  // subscription just hangs — a plain disabled composer with no explanation
  // was the result, not a notice. The mock reproduces the same hang (a
  // subscription that never terminates), so this only passes if the fix
  // reads the answer off the metadata that DOES load instead of waiting on
  // that REQ.
  it('an anonymous viewer of a private group gets the members-only notice, not a dead composer', async () => {
    activeUserHolder.current = null;
    render(GroupChat, { props: { pointer } });

    const note = await screen.findByTestId('group-restricted-note');
    expect(note.textContent).toContain('Only members can read and write in this channel.');
    // No identity to join with — the notice alone, no button.
    expect(within(note).queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('group-chat-input')).toBeNull();
  });

  // An admin (39001) who is not on the 39002 member list is the community
  // creator's own situation. Admins ARE members in NIP-29 — the header must
  // show no "request to join", and the composer must render (canWrite).
  it('admin who is not a listed member: no join affordance, composer renders', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'adminchat' } } });
    await screen.findByTestId('group-name');
    // Composer is available (admin can write); no header join, no join bar.
    await waitFor(() => expect(screen.queryByTestId('group-chat-input')).not.toBeNull(), {
      timeout: 8000
    });
    expect(screen.queryByTestId('group-join')).toBeNull();
    expect(screen.queryByTestId('group-join-bar')).toBeNull();
    expect(screen.queryByTestId('group-restricted-note')).toBeNull();
  });

  // The members modal opened from the chat header must offer the same role
  // assignment as the one opened from MembersView/MembershipPane — it used to
  // omit roleOptions, silently dropping the assign-role action here only.
  it('members modal from the chat header offers role assignment to an admin', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'adminchat' } } });
    await screen.findByTestId('group-name');
    await fireEvent.click(await screen.findByTestId('group-members-open'));
    await waitFor(() =>
      expect(
        document.querySelector(`[data-testid="member-assign-role"][data-pubkey="${OTHER}"]`)
      ).not.toBeNull()
    );
  });

  // A readable group the viewer hasn't joined: the relay would reject every
  // send ('blocked: unknown member'), so the composer gives way to a join
  // bar (laoc, 2026-08-19: an enabled input whose sends silently bounced).
  it('non-member of a readable group: join bar instead of composer', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
    const bar = await screen.findByTestId('group-join-bar');
    expect(bar.textContent).toContain('Join to write here.');
    expect(screen.queryByTestId('group-chat-input')).toBeNull();
  });

  // A closed group stores the 9021 for the admin queue — after sending, the
  // join affordances flip to the pending note instead of a Join button that
  // looks ignored (laoc, 2026-08-19: 'the join button kept there').
  it('closed group: request wording, and pending note after sending', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'ghostchat' } } });
    const bar = await screen.findByTestId('group-join-bar');
    const button = within(bar).getByTestId('group-join-bar-button');
    expect(button.textContent).toContain('Request to join');

    await fireEvent.click(button);
    await waitFor(() =>
      expect(screen.getByTestId('group-join-bar').textContent).toContain(
        'Request sent — waiting for approval.'
      )
    );
    expect(await screen.findByTestId('group-join-pending')).toBeTruthy();
    expect(screen.queryByTestId('group-join')).toBeNull();
  });

  it('a stored 9021 of mine keeps the pending state across a reload', async () => {
    relayOwn9021.value = [signWith({ kind: 9021, content: '', tags: [['h', 'ghostchat']] }, MY_SK)];
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'ghostchat' } } });
    expect(await screen.findByTestId('group-join-pending')).toBeTruthy();
    expect(screen.queryByTestId('group-join')).toBeNull();
  });

  it('sends a kind-9 h-tagged message to the group relay only', async () => {
    render(GroupChat, { props: { pointer } });
    await waitFor(() => screen.getByTestId('group-chat-input'));

    await typeIntoEditor(screen.getByTestId('group-chat-input'), 'hi group');
    await fireEvent.submit(
      /** @type {HTMLElement} */ (screen.getByTestId('group-chat-input').closest('form'))
    );

    await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
    const signed = publishMock.mock.calls[0][0];
    expect(signed.kind).toBe(9);
    expect(signed.content).toBe('hi group');
    expect(signed.tags[0]).toEqual(['h', 'beechat']);
    expect(signed.pubkey).toBe(ME);
  });

  describe('file attachments', () => {
    const FILE_URL = 'https://blossom.example/' + 'd'.repeat(64) + '.pdf';

    /** @param {File} file */
    async function attach(file) {
      const input = /** @type {HTMLInputElement} */ (screen.getByTestId('chat-attach-input'));
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      await fireEvent.change(input);
    }

    it('uploads the picked file, drops its URL into the draft, and sends it as imeta', async () => {
      render(GroupChat, { props: { pointer } });
      await waitFor(() => screen.getByTestId('group-chat-input'));

      await typeIntoEditor(screen.getByTestId('group-chat-input'), 'here you go');
      await attach(new File(['x'], 'worksheet.pdf', { type: 'application/pdf' }));

      const draft = /** @type {HTMLInputElement} */ (screen.getByTestId('group-chat-input'));
      await waitFor(() => expect(draft.textContent).toBe(`here you go ${FILE_URL}`));

      await fireEvent.submit(/** @type {HTMLElement} */ (draft.closest('form')));
      await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
      const signed = publishMock.mock.calls[0][0];
      expect(signed.kind).toBe(9);
      expect(signed.content).toBe(`here you go ${FILE_URL}`);
      expect(signed.tags).toContainEqual([
        'imeta',
        `url ${FILE_URL}`,
        'm application/pdf',
        `x ${'d'.repeat(64)}`,
        'size 1',
        'name worksheet.pdf'
      ]);
    });

    it('a failed upload toasts and leaves the draft alone', async () => {
      const { showToast } = await import('$lib/helpers/toast');
      uploadChatAttachmentMock.mockRejectedValueOnce(new Error('server down'));
      render(GroupChat, { props: { pointer } });
      await waitFor(() => screen.getByTestId('group-chat-input'));

      await typeIntoEditor(screen.getByTestId('group-chat-input'), 'my draft');
      await attach(new File(['x'], 'worksheet.pdf', { type: 'application/pdf' }));

      await waitFor(() =>
        expect(showToast).toHaveBeenCalledWith('Upload failed. Please try again.', 'error')
      );
      expect(screen.getByTestId('group-chat-input').textContent).toBe('my draft');
    });

    it('rejects a file over the blossom size cap without uploading', async () => {
      const { showToast } = await import('$lib/helpers/toast');
      render(GroupChat, { props: { pointer } });
      await waitFor(() => screen.getByTestId('group-chat-input'));

      const big = new File(['x'], 'huge.zip', { type: 'application/zip' });
      Object.defineProperty(big, 'size', { value: 100 * 1024 * 1024 });
      await attach(big);

      await waitFor(() =>
        expect(showToast).toHaveBeenCalledWith(expect.stringContaining('too large'), 'error')
      );
      expect(uploadChatAttachmentMock).not.toHaveBeenCalled();
    });
  });

  it('a rejected reaction tells the user instead of failing silently', async () => {
    const { showToast } = await import('$lib/helpers/toast');
    publishMock.mockResolvedValueOnce({ ok: false, message: 'rate-limited: slow down' });
    const { container } = render(GroupChat, { props: { pointer } });
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pick-stub"]')).toBeTruthy();
    });
    await fireEvent.click(
      /** @type {HTMLElement} */ (container.querySelector('[data-testid="pick-stub"]'))
    );
    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('Reaction could not be sent', 'error')
    );
  });

  it('a membership refusal says JOIN FIRST, not a generic failure', async () => {
    // Measured on the buzz relay: "blocked: unknown member".
    const { showToast } = await import('$lib/helpers/toast');
    publishMock.mockResolvedValueOnce({ ok: false, message: 'blocked: unknown member' });
    const { container } = render(GroupChat, { props: { pointer } });
    await waitFor(() => {
      expect(container.querySelector('[data-testid="pick-stub"]')).toBeTruthy();
    });
    await fireEvent.click(
      /** @type {HTMLElement} */ (container.querySelector('[data-testid="pick-stub"]'))
    );
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Join this group first', 'warning'));
  });

  it('asks the GROUP relay for the profiles of authors and roster', async () => {
    // Members of a closed host often have no kind-0 on our lookup relays;
    // the host itself has them (Armada asks the same source).
    render(GroupChat, { props: { pointer } });
    await waitFor(
      () => {
        const profileReqs = requestCalls.filter((f) => f?.kinds?.length === 1 && f.kinds[0] === 0);
        expect(profileReqs.length).toBeGreaterThan(0);
        // The newest request carries the full set once the timeline landed.
        expect(profileReqs.at(-1).authors).toEqual(expect.arrayContaining([OTHER]));
      },
      { timeout: 2000 }
    );
  });

  // QA C1: an open channel admits on the spot — "Join request sent" read
  // like a pending approval.
  it('joining an open channel says you joined, not that a request was sent', async () => {
    const { showToast } = await import('$lib/helpers/toast');
    /** @type {any} */ (showToast).mockClear();
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
    await fireEvent.click(await screen.findByTestId('group-join'));
    // Decided by the refreshed roster: openchat lists me ~1.2 s after the 9021.
    await waitFor(
      () => expect(showToast).toHaveBeenCalledWith('You joined the channel', 'success'),
      { timeout: 5000 }
    );
    expect(showToast).not.toHaveBeenCalledWith('Join request sent', 'success');
  });

  // Task 16 review: leaving within the roster window used to toast the
  // stale outcome ("request sent") on whatever page came next.
  it('a join left before the roster answered toasts nothing after unmount', async () => {
    const { showToast } = await import('$lib/helpers/toast');
    const { unmount } = render(GroupChat, {
      props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } }
    });
    await fireEvent.click(await screen.findByTestId('group-join'));
    await waitFor(() => expect(publishMock).toHaveBeenCalled());
    /** @type {any} */ (showToast).mockClear();
    unmount();
    await new Promise((r) => setTimeout(r, 2500));
    expect(showToast).not.toHaveBeenCalledWith('Join request sent', 'success');
    expect(showToast).not.toHaveBeenCalledWith('You joined the channel', 'success');
  });

  it('requesting to join a closed channel keeps the request wording', async () => {
    const { showToast } = await import('$lib/helpers/toast');
    /** @type {any} */ (showToast).mockClear();
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'walledchat' } } });
    const note = await screen.findByTestId('group-restricted-note');
    await fireEvent.click(within(note).getByRole('button', { name: 'Request to join' }));
    // The roster stays unreadable (restricted): the `closed` marker decides.
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Join request sent', 'success'), {
      timeout: 5000
    });
  });

  it('join publishes a 9021 to the group relay and mirrors the group into the 10009 list', async () => {
    // A list I already have: the write is refused when there is no copy and
    // no relay of mine confirmed that none exists (personal-groups-list.test.js).
    eventStore.add(
      signWith(
        {
          kind: 10009,
          tags: [['group', 'other', GROUP_RELAY]],
          created_at: Math.floor(Date.now() / 1000) + 10
        },
        MY_SK
      )
    );
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
    // I'm not in openchat's members list -> Join button shows
    const joinButton = await screen.findByTestId('group-join');
    await fireEvent.click(joinButton);

    await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
    const joinEvent = publishMock.mock.calls[0][0];
    expect(joinEvent.kind).toBe(9021);
    expect(joinEvent.tags).toEqual([['h', 'openchat']]);

    await waitFor(() => expect(publishOptimisticMock).toHaveBeenCalledTimes(1));
    const listEvent = publishOptimisticMock.mock.calls[0][0];
    expect(listEvent.kind).toBe(10009);
    expect(listEvent.tags).toContainEqual(['group', 'openchat', GROUP_RELAY]);
    expect(listEvent.tags).toContainEqual(['group', 'other', GROUP_RELAY]);
  });

  // Pyramid: an accepted 9021 is followed within ~100ms by the relay's own
  // put-user, and the composer should unlock without a reload. Timing design
  // (the point of this test): the mock relay materialises the roster update
  // 1.2s of REAL wall-clock time after the 9021 lands — AFTER the component's
  // immediate re-request bump, but BEFORE its 800ms admin-op heal timer, and
  // still inside GroupChat's JOIN_ROSTER_HEAL_DELAY_MS (1500ms) follow-up —
  // so it straddles exactly the gap only that dedicated join timer covers.
  // Margins below are deliberately wide (real setTimeout, no fake timers —
  // see the file-level note on that tradeoff) because this project has a
  // documented flaky-under-load class for real-timer tests on a busy CI
  // runner (laoc, 2026-08-19).
  it('unlocks the composer once a slower relay materialises the accepted self-join', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
    const joinButton = await screen.findByTestId('group-join');
    await fireEvent.click(joinButton);
    await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));

    // Too soon: the relay has not materialised the roster change yet, so
    // the composer must still be gated behind the join bar.
    expect(screen.queryByTestId('group-chat-input')).toBeNull();

    await waitFor(
      () => {
        expect(screen.getByTestId('group-chat-input')).toBeTruthy();
      },
      { timeout: 8000, interval: 100 }
    );
    expect(screen.queryByTestId('group-join-bar')).toBeNull();
  }, 15000);

  // laoc, 2026-08-19: a member whose roster read hadn't answered yet was
  // shown Beitreten, and clicking it surfaced the relay's 'duplicate:
  // already a member' as a raw error. Two guards: no join/leave until the
  // roster REQ has ANSWERED, and the duplicate refusal is a friendly no-op.
  it('offers neither Join nor Leave while the roster has not answered', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'silentchat' } } });
    // Give effects a beat — the button must not appear at all.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('group-join')).toBeNull();
    expect(screen.queryByTestId('group-leave')).toBeNull();
  });

  it("an 'already a member' refusal is a friendly no-op, not an error", async () => {
    publishMock.mockRejectedValueOnce(new Error('duplicate: already a member'));
    const { showToast } = await import('$lib/helpers/toast');
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
    const joinButton = await screen.findByTestId('group-join');
    await fireEvent.click(joinButton);
    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('You are already a member.', 'info')
    );
    expect(showToast).not.toHaveBeenCalledWith('Request failed', 'error');
  });

  // The header's small labels, end to end: what the RELAY announces about
  // itself (NIP-11) and what the group says about getting in.
  it('shows what the relay announces about itself', async () => {
    render(GroupChat, { props: { pointer } });
    await screen.findByTestId('group-name');

    const badges = await screen.findByTestId('group-badges');
    expect(badges.textContent).toContain('Sign-in required');
    expect(badges.textContent).toContain('NIP-29');
    // NIP-11 `software` is a URL by convention; the last segment is the name.
    expect(badges.textContent).toContain('pyramid 1.2');
  });

  // The fixture is `private` AND carries the dead `public`/`open` tags of an
  // older NIP-29 draft — the ones applesauce still reads. Reading access off
  // the PARSED metadata instead of the event's own tags would label this
  // members-only group as open, so this is the test that makes the choice of
  // input load-bearing rather than incidental.
  it('reads access from the group event, not from the dead openness tags', async () => {
    render(GroupChat, { props: { pointer } });
    await screen.findByTestId('group-name');

    expect(await screen.findByTestId('group-badge-members')).toBeTruthy();
    // `closed` is absent, and members-only already says what a reader needs.
    expect(screen.queryByTestId('group-badge-invite')).toBeNull();
  });

  // The disclosure line above the composer: who can read, in numbers.
  it('shows the members count on the disclosure line for a standalone private group', async () => {
    render(GroupChat, { props: { pointer } });
    await screen.findByTestId('group-name');

    // Standalone group -> no linked community -> the stricter 'invited'
    // reading (see access-choice.js), but the count is the same roster
    // either way: `membersEvent` carries exactly one member.
    const line = await screen.findByTestId('disclosure-line');
    expect(line.textContent).toBe('Readable by 2 selected members.');
  });

  it('shows the world-readable disclosure line for a group without `private`', async () => {
    // The genuinely-open combination: relay does NOT gate reads behind
    // NIP-42, and the group carries no `private` tag either.
    relayInfoHolder.info = { ...relayInfoHolder.info, limitation: { auth_required: false } };
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
    await screen.findByTestId('group-name');

    const line = await screen.findByTestId('disclosure-line');
    expect(line.textContent).toBe(
      'Anyone on the network can read along — even without an account.'
    );
  });

  // Finding 2: overstating openness is the harmful direction. A host that
  // gates every read behind NIP-42 (relayInfoHolder's default) means a 39000
  // lacking `private` is still only readable by whoever the relay admits —
  // the disclosure line must say MEMBERS, not world.
  it('shows the members-wording disclosure line when the relay requires auth even though the channel has no `private` tag', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'authchat' } } });
    await screen.findByTestId('group-name');

    const line = await screen.findByTestId('disclosure-line');
    expect(line.textContent).toBe('Readable by all 1 members.');
  });

  // Finding 5: a members/invited line with count 0 is not information, it's
  // ambiguous between "empty roster" and "roster hasn't arrived" — hide it.
  it('hides the disclosure line for a members/invited channel with an empty roster', async () => {
    render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'emptychat' } } });
    await screen.findByTestId('group-name');

    // Give any (absent) disclosure line a chance to render before asserting
    // its absence.
    await waitFor(() => expect(screen.queryByTestId('group-badges')).toBeTruthy());
    expect(screen.queryByTestId('disclosure-line')).toBeNull();
  });

  // The kind-10222 `group` pointer's access marker is RETIRED (2026-08-20):
  // channels are discovered from the relay subtree, and a `private` channel is
  // always 'invited' — whatever a joined community's (now-ignored) pointer
  // marker says. The disclosure reads "selected members", never "all members".
  // ("all community members, privately" is Concord's job now.)
  it('ignores a joined community’s retired `members` pointer marker — a private channel stays invited-wording', async () => {
    joinedCommunikeyEventsHolder.events = [
      {
        kind: 10222,
        pubkey: 'f'.repeat(64),
        tags: [
          ['d', ''],
          ['group', pointer.id, pointer.relay, 'Bee Chat', 'members']
        ]
      }
    ];
    render(GroupChat, { props: { pointer } });
    await screen.findByTestId('group-name');

    const line = await screen.findByTestId('disclosure-line');
    expect(line.textContent).toBe('Readable by 2 selected members.');
  });

  // A channel opened from a host directory used to be a dead end: the chat
  // named its host in plain text, so the only way back to that host's other
  // channels was the browser's back button.
  it('names the host as a way back to its other channels', async () => {
    render(GroupChat, { props: { pointer } });
    const link = await screen.findByTestId('group-host-link');
    expect(link.getAttribute('href')).toBe(`/relays/${encodeURIComponent(GROUP_RELAY)}`);
    expect(link.textContent).toContain('groups.example.com');
  });

  /** @param {HTMLElement} container */
  const bodies = (container) =>
    [...container.querySelectorAll('[data-testid="ncr-content"]')].map((el) => el.textContent);

  describe('threading', () => {
    // ORDER MATTERS IN HERE. The EventStore is created once for the module, so
    // a message published by one test is still in the timeline for the next.
    // Tests that assert the panel's EXACT contents must therefore come before
    // any test that sends something; adding a publishing test above them will
    // break them, and the failure will look like a threading bug.
    /** Timeline order is oldest first: [0] is `otherRoot`, [1] is `chatEvent`. */
    const openLinks = () => screen.getAllByTestId('thread-open');

    // Flotilla-style (laoc, 2026-12-15): a reply reads inline in the
    // timeline; the root still counts its replies and opens the thread.
    it('shows replies inline in the timeline and offers the thread on the root', async () => {
      const { container } = render(GroupChat, { props: { pointer } });
      await waitFor(() => expect(bodies(container)).toContain('hello from armada'));

      expect(bodies(container)).toContain('first reply');
      expect(bodies(container)).toContain('reply to the reply');
      expect(bodies(container)).toContain('an unrelated message');
      expect(bodies(container)).toContain('a reply over there');
      // The count is per-message, not per-timeline, and the older root's
      // single reply exercises the singular label.
      const links = screen.getAllByTestId('thread-open').map((el) => el.textContent);
      expect(links).toEqual(['1 reply', '3 replies']);
      expect(screen.queryByTestId('thread-panel')).toBeNull();
    });

    // The nested reply names `firstReply` in its `reply` tag and `chatEvent`
    // in its `root` tag. Filing by the reply tag would put it in a thread of
    // its own, so its presence HERE is what proves root resolution ran.
    it('opens a panel holding the root and every reply in the thread, at any depth', async () => {
      const { container } = render(GroupChat, { props: { pointer } });
      await waitFor(() => expect(screen.getAllByTestId('thread-open')).toHaveLength(2));
      await fireEvent.click(openLinks()[1]);

      const panel = /** @type {HTMLElement} */ (await screen.findByTestId('thread-panel'));
      expect(bodies(panel)).toEqual([
        'hello from armada',
        'first reply',
        'reply to the reply',
        'legacy nested reply'
      ]);
      // ...and closing it puts the timeline back.
      await fireEvent.click(screen.getByTestId('thread-panel-close'));
      await waitFor(() => expect(screen.queryByTestId('thread-panel')).toBeNull());
      expect(bodies(container)).toContain('hello from armada');
    });

    // A reply written by the SHIPPED app names a mid-thread message. Filing
    // by the named id alone put it under a parent that is itself filed away:
    // absent from the timeline, absent from every reachable thread, gone from
    // the app entirely. Reachable only where the relay does not validate
    // ancestry — which is every relay except a Buzz-hosted one.
    it('shows a reply written by the pre-fix app in the thread it belongs to', async () => {
      const { container } = render(GroupChat, { props: { pointer } });
      await waitFor(() => expect(screen.getAllByTestId('thread-open')).toHaveLength(2));

      expect(bodies(container)).toContain('legacy nested reply');
      await fireEvent.click(openLinks()[1]);
      const panel = /** @type {HTMLElement} */ (await screen.findByTestId('thread-panel'));
      expect(bodies(panel)).toEqual([
        'hello from armada',
        'first reply',
        'reply to the reply',
        'legacy nested reply'
      ]);
    });

    // Its own affordance was a trap: the row snippet is shared, so a
    // mid-thread message with replies filed under it rendered an "N replies"
    // link inside the panel; clicking it set a root that is not in the
    // timeline and unmounted the whole panel. Root resolution removes the
    // cause; this removes the category.
    it('offers no thread link inside the panel — you are already in the thread', async () => {
      render(GroupChat, { props: { pointer } });
      await waitFor(() => expect(screen.getAllByTestId('thread-open')).toHaveLength(2));
      await fireEvent.click(openLinks()[1]);

      const panel = /** @type {HTMLElement} */ (await screen.findByTestId('thread-panel'));
      expect(panel.querySelectorAll('[data-testid="thread-open"]')).toHaveLength(0);
      // Control: the timeline still has its links, so this is not "the
      // affordance is gone everywhere".
      expect(screen.getAllByTestId('thread-open').length).toBe(2);
    });

    it('sends a panel reply against the thread root by default', async () => {
      render(GroupChat, { props: { pointer } });
      await waitFor(() => expect(screen.getAllByTestId('thread-open')).toHaveLength(2));
      await fireEvent.click(openLinks()[1]);

      const input = await screen.findByTestId('thread-chat-input');
      await typeIntoEditor(input, 'me too');
      await fireEvent.submit(/** @type {HTMLElement} */ (input.closest('form')));

      await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
      const signed = publishMock.mock.calls[0][0];
      expect(signed.content).toBe('me too');
      // The root is top-level, so the reply keeps the single-tag shape.
      expect(signed.tags.filter((/** @type {string[]} */ t) => t[0] === 'e')).toEqual([
        ['e', chatEvent.id, '', 'reply']
      ]);
    });

    // The load-bearing publish case: answering a reply from inside the panel
    // has to inherit the thread root rather than start a new thread.
    it('sends a reply-to-a-reply as the conformant root+reply pair', async () => {
      render(GroupChat, { props: { pointer } });
      await waitFor(() => expect(screen.getAllByTestId('thread-open')).toHaveLength(2));
      await fireEvent.click(openLinks()[1]);

      const panel = /** @type {HTMLElement} */ (await screen.findByTestId('thread-panel'));
      // Second row in the panel is `firstReply` (row 0 is the root).
      const replyButtons = panel.querySelectorAll('button[title="Reply"]');
      await fireEvent.click(replyButtons[1]);

      const input = screen.getByTestId('thread-chat-input');
      await typeIntoEditor(input, 'answering the reply');
      await fireEvent.submit(/** @type {HTMLElement} */ (input.closest('form')));

      await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
      const signed = publishMock.mock.calls[0][0];
      expect(signed.tags.filter((/** @type {string[]} */ t) => t[0] === 'e')).toEqual([
        ['e', chatEvent.id, '', 'root'],
        ['e', firstReply.id, '', 'reply']
      ]);
    });

    // The timeline stays beside the panel, so a second thread can be opened
    // without closing the first. That path never touches `closeThread`, and
    // an armed target carried across would send the next message into the
    // thread the user just left.
    it('forgets the reply target when switching straight to another thread', async () => {
      render(GroupChat, { props: { pointer } });
      await waitFor(() => expect(screen.getAllByTestId('thread-open')).toHaveLength(2));
      await fireEvent.click(openLinks()[1]);

      const panel = /** @type {HTMLElement} */ (await screen.findByTestId('thread-panel'));
      await fireEvent.click(panel.querySelectorAll('button[title="Reply"]')[1]);
      await waitFor(() => expect(screen.queryByTestId('chat-reply-strip')).not.toBeNull());

      // Straight to the other thread — no close in between.
      await fireEvent.click(openLinks()[0]);
      await waitFor(() =>
        expect(bodies(/** @type {HTMLElement} */ (screen.getByTestId('thread-panel')))).toEqual([
          'an unrelated message',
          'a reply over there'
        ])
      );

      const input = screen.getByTestId('thread-chat-input');
      await typeIntoEditor(input, 'over here now');
      await fireEvent.submit(/** @type {HTMLElement} */ (input.closest('form')));

      await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
      expect(
        publishMock.mock.calls[0][0].tags.filter((/** @type {string[]} */ t) => t[0] === 'e')
      ).toEqual([['e', otherRoot.id, '', 'reply']]);
    });

    // Aiming at a reply, closing the panel and opening it again must not leave
    // the old target armed: the next thing typed would silently answer a
    // message the user is no longer looking at.
    it('forgets the reply target when the thread is reopened', async () => {
      render(GroupChat, { props: { pointer } });
      await waitFor(() => expect(screen.getAllByTestId('thread-open')).toHaveLength(2));
      await fireEvent.click(openLinks()[1]);

      const panel = /** @type {HTMLElement} */ (await screen.findByTestId('thread-panel'));
      await fireEvent.click(panel.querySelectorAll('button[title="Reply"]')[1]);
      await waitFor(() => expect(screen.queryByTestId('chat-reply-strip')).not.toBeNull());

      await fireEvent.click(screen.getByTestId('thread-panel-close'));
      await waitFor(() => expect(screen.queryByTestId('thread-panel')).toBeNull());
      await fireEvent.click(openLinks()[1]);
      await screen.findByTestId('thread-panel');

      const input = screen.getByTestId('thread-chat-input');
      await typeIntoEditor(input, 'fresh start');
      await fireEvent.submit(/** @type {HTMLElement} */ (input.closest('form')));

      await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
      expect(
        publishMock.mock.calls[0][0].tags.filter((/** @type {string[]} */ t) => t[0] === 'e')
      ).toEqual([['e', chatEvent.id, '', 'reply']]);
    });

    // Two composers are mounted at once. A single shared draft would leak the
    // thread reply into the timeline input and vice versa.
    it('keeps the timeline draft and the thread draft apart', async () => {
      render(GroupChat, { props: { pointer } });
      await waitFor(() => expect(screen.getAllByTestId('thread-open')).toHaveLength(2));
      await typeIntoEditor(screen.getByTestId('group-chat-input'), 'timeline draft');
      await fireEvent.click(openLinks()[1]);

      const threadInput = await screen.findByTestId('thread-chat-input');
      expect(threadInput.textContent).toBe('');
      await typeIntoEditor(threadInput, 'thread draft');
      expect(screen.getByTestId('group-chat-input').textContent).toBe('timeline draft');
    });
  });

  describe('scheduled meetings', () => {
    const meetPointer = { relay: GROUP_RELAY, id: 'meetchat' };

    it('subscribes to meetings and deletions alongside chat on the group relay', async () => {
      render(GroupChat, { props: { pointer: meetPointer } });
      await waitFor(() => {
        const chatSub = subscriptionCalls.find((filters) =>
          filters.some((f) => f?.kinds?.includes(9) && f?.['#h']?.[0] === 'meetchat')
        );
        expect(chatSub?.find((f) => f?.kinds?.includes(9))?.kinds).toContain(31923);
        // Meetings get their own window, so a busy chat cannot push the
        // upcoming ones out of the 100-message replay.
        expect(chatSub?.some((f) => f?.kinds?.length === 1 && f.kinds[0] === 31923)).toBe(true);
        // NIP-09 deletions of meetings (author deletes on another device).
        expect(chatSub?.some((f) => f?.kinds?.includes(5) && f?.['#h']?.[0] === 'meetchat')).toBe(
          true
        );
      });
      expect(relayCalls.every((url) => url === GROUP_RELAY)).toBe(true);
    });

    it('renders a meeting card for this channel’s meeting only, and feeds the bar', async () => {
      const { container } = render(GroupChat, { props: { pointer: meetPointer } });
      const cards = await screen.findAllByTestId('meeting-card-stub');
      expect(cards.map((c) => c.dataset.id)).toEqual([meetingEvent.id]);
      expect(cards[0].dataset.group).toBe('meetchat');
      expect(cards[0].dataset.user).toBe(ME);
      // The description lives in the card, not twice in the bubble.
      const contents = [...container.querySelectorAll('[data-testid="ncr-content"]')].map(
        (el) => el.textContent
      );
      expect(contents).toContain('see you there');
      expect(contents).not.toContain('agenda in the card, not the bubble');
      expect(contents).not.toContain('two h tags');
      expect(screen.getByTestId('meeting-bar-stub').dataset.ids).toBe(meetingEvent.id);
    });

    it('joins the channel call from the card and the bar', async () => {
      render(GroupChat, { props: { pointer: meetPointer } });
      await fireEvent.click(await screen.findByTestId('meeting-card-stub-join'));
      await waitFor(() => expect(joinGroupCallMock).toHaveBeenCalledTimes(1));
      expect(joinGroupCallMock.mock.calls[0][0]).toEqual(meetPointer);
      await fireEvent.click(screen.getByTestId('meeting-bar-stub-join'));
      await waitFor(() => expect(joinGroupCallMock).toHaveBeenCalledTimes(2));
    });

    it('"Termin planen" in the ⋯ menu opens the dialog in channel mode', async () => {
      const { modalStore } = await import('$lib/stores/modal.svelte.js');
      const openModal = vi.spyOn(modalStore, 'openModal').mockImplementation(() => {});
      render(GroupChat, { props: { pointer: meetPointer } });
      await fireEvent.click(await screen.findByTestId('group-more-menu'));
      const item = await screen.findByTestId('group-meeting-schedule');
      expect(item.textContent?.trim()).toBe('Schedule a meeting');
      await fireEvent.click(item);
      expect(openModal).toHaveBeenCalledTimes(1);
      const type = openModal.mock.calls[0][0];
      const props = /** @type {any} */ (openModal.mock.calls[0][1]);
      expect(type).toBe('calendarEvent');
      expect(props.mode).toBe('create');
      expect(props.groupMeeting.pointer).toEqual(meetPointer);
      expect(props.groupMeeting.channelName).toBe('Meet Chat');
      expect(props.groupMeeting.channelUrl).toBe(
        `${window.location.origin}${window.location.pathname}?channel=meetchat`
      );
      expect([...props.groupMeeting.memberPubkeys].sort()).toEqual([ME, OTHER].sort());
      openModal.mockRestore();
    });

    it('"Bearbeiten" on a card opens the dialog in channel EDIT mode with the meeting and its pass', async () => {
      const { modalStore } = await import('$lib/stores/modal.svelte.js');
      const openModal = vi.spyOn(modalStore, 'openModal').mockImplementation(() => {});
      render(GroupChat, { props: { pointer: meetPointer } });
      await fireEvent.click(await screen.findByTestId('meeting-card-stub-edit'));
      expect(openModal).toHaveBeenCalledTimes(1);
      const [type, props] = /** @type {any[]} */ (openModal.mock.calls[0]);
      expect(type).toBe('calendarEvent');
      expect(props.mode).toBe('edit');
      expect(props.existingRawEvent.id).toBe(meetingEvent.id);
      expect(props.existingEvent.dTag).toBe('meeting-1');
      expect(props.existingEvent.start).toBe(
        Number(meetingEvent.tags.find((t) => t[0] === 'start')?.[1])
      );
      expect(props.groupMeeting.pointer).toEqual(meetPointer);
      expect(props.groupMeeting.channelName).toBe('Meet Chat');
      expect(props.groupMeeting.channelUrl).toBe(
        `${window.location.origin}${window.location.pathname}?channel=meetchat`
      );
      expect(props.groupMeeting.guestPass).toEqual({ id: 'pass-stub' });
      openModal.mockRestore();
    });

    // One authenticated listing per channel visit feeds every card's guest
    // link (not one per card), and only for a meeting of mine not yet over.
    it('lists the channel passes once for my upcoming meeting', async () => {
      listCallPassesMock.mockClear();
      const nip44 = { encrypt: async () => '', decrypt: async () => '' };
      activeUserHolder.current = { pubkey: ME, signer: { signEvent, nip44 } };
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'ownmeetchat' } } });
      await screen.findAllByTestId('meeting-card-stub');
      await waitFor(() => expect(listCallPassesMock).toHaveBeenCalledTimes(1));
      expect(listCallPassesMock.mock.calls[0][1]).toBe('ownmeetchat');
    });

    it('does not list passes for someone else’s meeting or without NIP-44', async () => {
      listCallPassesMock.mockClear();
      const nip44 = { encrypt: async () => '', decrypt: async () => '' };
      activeUserHolder.current = { pubkey: ME, signer: { signEvent, nip44 } };
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'meetchat' } } });
      await screen.findAllByTestId('meeting-card-stub');
      cleanup();
      activeUserHolder.current = { pubkey: ME, signer: { signEvent } };
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'ownmeetchat' } } });
      await screen.findAllByTestId('meeting-card-stub');
      await new Promise((r) => setTimeout(r, 50));
      expect(listCallPassesMock).not.toHaveBeenCalled();
    });

    // Termi's "Als Call im Kanal planen": the draft waits for its channel.
    it('offers a draft Termi prepared and opens the dialog filled in, once', async () => {
      const { modalStore } = await import('$lib/stores/modal.svelte.js');
      const { pendingMeeting } = await import('$lib/stores/pending-meeting.svelte.js');
      const openModal = vi.spyOn(modalStore, 'openModal').mockImplementation(() => {});
      const draft = { kind: 31923, content: '', tags: [['title', 'Edufeed-Call']] };
      try {
        render(GroupChat, { props: { pointer: meetPointer } });
        await screen.findByTestId('group-more-menu');
        expect(screen.queryByTestId('group-pending-meeting')).toBeNull();
        pendingMeeting.draft = /** @type {any} */ (draft);
        pendingMeeting.title = 'Edufeed-Call';
        const strip = await screen.findByTestId('group-pending-meeting');
        expect(strip.textContent).toContain('Edufeed-Call');
        await fireEvent.click(screen.getByTestId('group-pending-meeting-plan'));
        const props = /** @type {any} */ (openModal.mock.calls[0][1]);
        expect(props.prefillDraft).toEqual(draft);
        expect(props.groupMeeting.pointer).toEqual(meetPointer);
        await waitFor(() => expect(screen.queryByTestId('group-pending-meeting')).toBeNull());
        expect(pendingMeeting.draft).toBeNull();
      } finally {
        pendingMeeting.draft = null;
        openModal.mockRestore();
      }
    });

    it('quotes the meeting title when replying to a meeting row', async () => {
      const { container } = render(GroupChat, { props: { pointer: meetPointer } });
      await screen.findAllByTestId('meeting-card-stub');
      const row = /** @type {HTMLElement} */ (
        container.querySelector(`[data-message-id="${meetingEvent.id}"]`)
      );
      await fireEvent.click(
        /** @type {HTMLElement} */ (row.querySelector('button[title="Reply"]'))
      );
      await waitFor(() => expect(container.textContent).toContain('↩ Elternabend'));
    });

    // Final review 3: the dialog offers guest links only where the relay
    // speaks call passes — probed for the AV channel, handed in with the props.
    it.each([true, false])(
      'hands the call-pass probe result (%s) to the meeting dialog',
      async (supported) => {
        probeCallPassSupport.mockResolvedValue(supported);
        const { modalStore } = await import('$lib/stores/modal.svelte.js');
        const openModal = vi.spyOn(modalStore, 'openModal').mockImplementation(() => {});
        try {
          render(GroupChat, { props: { pointer: meetPointer } });
          await waitFor(() =>
            expect(probeCallPassSupport).toHaveBeenCalledWith(GROUP_RELAY, 'meetchat')
          );
          await new Promise((r) => setTimeout(r, 0));
          await fireEvent.click(await screen.findByTestId('group-more-menu'));
          await fireEvent.click(await screen.findByTestId('group-meeting-schedule'));
          const props = /** @type {any} */ (openModal.mock.calls[0][1]);
          expect(props.groupMeeting.passesSupported).toBe(supported);
        } finally {
          openModal.mockRestore();
          probeCallPassSupport.mockResolvedValue(false);
        }
      }
    );

    // Issue d0ab04d0: the dialog also learns whether calls are on and whether
    // this user may switch them on (admin, relay hosts calls) — General
    // starts without calls, so that is how its organiser gets a guest option.
    it('hands the call state and the admin switch to the meeting dialog', async () => {
      avProbe.supported = true;
      const { modalStore } = await import('$lib/stores/modal.svelte.js');
      const openModal = vi.spyOn(modalStore, 'openModal').mockImplementation(() => {});
      try {
        render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'adminchat' } } });
        await screen.findByTestId('group-call-start');
        await fireEvent.click(await screen.findByTestId('group-more-menu'));
        await fireEvent.click(await screen.findByTestId('group-meeting-schedule'));
        const props = /** @type {any} */ (openModal.mock.calls[0][1]);
        expect(props.groupMeeting.callsEnabled).toBe(false);
        expect(props.groupMeeting.canEnableCalls).toBe(true);
        expect(props.groupMeeting.passesSupported).toBe(false);
      } finally {
        openModal.mockRestore();
        avProbe.supported = false;
      }
    });

    it('copies the channel link from the more-actions menu', async () => {
      const writeText = vi.fn((/** @type {string} */ _url) => Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      const chanPointer = { relay: GROUP_RELAY, id: 'openchat' };
      render(GroupChat, { props: { pointer: chanPointer } });
      await fireEvent.click(await screen.findByTestId('group-more-menu'));
      await fireEvent.click(await screen.findByTestId('group-copy-link'));
      const { groupPointerString } = await import('$lib/groups/groups.js');
      const url = String(writeText.mock.calls[0]?.[0]);
      // linkifiers (Element, the app's own) stop at a raw apostrophe
      expect(url).not.toContain("'");
      expect(decodeURIComponent(url)).toBe(
        `${window.location.origin}/groups/${groupPointerString(chanPointer)}`
      );
    });

    it('offers no "Termin planen" to a non-member', async () => {
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
      await fireEvent.click(await screen.findByTestId('group-more-menu'));
      await screen.findByTestId('group-copy-link');
      expect(screen.queryByTestId('group-meeting-schedule')).toBeNull();
    });
  });

  describe('room polls', () => {
    const pollPointer = { relay: GROUP_RELAY, id: 'pollchat' };

    // The relay-side contract: the fake serves fixture events regardless of
    // filters, so the rendering tests below cannot catch a forgotten relay
    // filter — this one pins the actual REQ shapes (Armada parity: 1068 rides
    // the timeline filter, votes are their own h-scoped 1018 filter).
    it('subscribes to polls and votes alongside chat on the group relay', async () => {
      render(GroupChat, { props: { pointer: pollPointer } });
      await waitFor(() => {
        const chatSub = subscriptionCalls.find((filters) =>
          filters.some((f) => f?.kinds?.includes(9) && f?.['#h']?.[0] === 'pollchat')
        );
        expect(chatSub).toBeTruthy();
        const timelineFilter = chatSub?.find((f) => f?.kinds?.includes(9));
        expect(timelineFilter?.kinds).toContain(1068);
        const votesFilter = chatSub?.find((f) => f?.kinds?.includes(1018));
        expect(votesFilter?.['#h']).toEqual(['pollchat']);
      });
    });

    it('renders an Armada-shaped poll event as a poll row with its tally', async () => {
      const { container } = render(GroupChat, { props: { pointer: pollPointer } });
      // The question is the event content, rendered by the bubble itself.
      await waitFor(() => {
        const contents = [...container.querySelectorAll('[data-testid="ncr-content"]')].map(
          (el) => el.textContent
        );
        expect(contents).toContain('Which day suits?');
      });
      // Options render as selectable buttons (shared PollBody layout); the
      // tally stays hidden until revealed, with OTHER's vote already folded.
      await screen.findByRole('button', { name: 'Friday' });
      expect(screen.getByRole('button', { name: 'Monday' })).toBeTruthy();
      expect(screen.getByText('1 voter')).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Show results without voting' }));
      const friday = await screen.findByText('Friday');
      expect(friday.parentElement?.textContent).toContain('100% · 1');
    });

    it('voting publishes an h-tagged kind-1018 to the group relay', async () => {
      render(GroupChat, { props: { pointer: pollPointer } });
      await fireEvent.click(await screen.findByRole('button', { name: 'Monday' }));
      await fireEvent.click(screen.getByRole('button', { name: 'Cast vote' }));

      await waitFor(() => {
        const vote = publishMock.mock.calls.map((c) => c[0]).find((e) => e?.kind === 1018);
        expect(vote).toBeTruthy();
        expect(vote.content).toBe('');
        expect(vote.tags).toContainEqual(['e', pollEvent.id]);
        expect(vote.tags).toContainEqual(['h', 'pollchat']);
        expect(vote.tags).toContainEqual(['response', 'opt-a']);
      });
    });

    it('creates an Armada-shaped poll from the composer poll modal', async () => {
      render(GroupChat, { props: { pointer: pollPointer } });
      await fireEvent.click(await screen.findByTestId('chat-poll-button'));

      const question = await screen.findByTestId('group-poll-question');
      await fireEvent.input(question, { target: { value: 'Pizza or pasta?' } });
      const options = screen.getAllByTestId(/group-poll-option-/);
      await fireEvent.input(options[0], { target: { value: 'Pizza' } });
      await fireEvent.input(options[1], { target: { value: 'Pasta' } });
      await fireEvent.click(screen.getByTestId('group-poll-create'));

      await waitFor(() => {
        const poll = publishMock.mock.calls.map((c) => c[0]).find((e) => e?.kind === 1068);
        expect(poll).toBeTruthy();
        expect(poll.content).toBe('Pizza or pasta?');
        expect(poll.tags[0]).toEqual(['h', 'pollchat']);
        const optionTags = poll.tags.filter((/** @type {string[]} */ t) => t[0] === 'option');
        expect(optionTags.map((/** @type {string[]} */ t) => t[2])).toEqual(['Pizza', 'Pasta']);
        // Distinct generated ids per option.
        expect(optionTags[0][1]).toBeTruthy();
        expect(optionTags[0][1]).not.toBe(optionTags[1][1]);
        expect(poll.tags).toContainEqual(['polltype', 'singlechoice']);
        expect(poll.tags).toContainEqual(['alt', 'Poll: Pizza or pasta?']);
        expect(poll.tags).toContainEqual(['relay', GROUP_RELAY]);
        // Default duration (7 days, Armada's default) lands as endsAt.
        const endsAt = poll.tags.find((/** @type {string[]} */ t) => t[0] === 'endsAt')?.[1];
        expect(Number(endsAt)).toBeGreaterThan(Math.floor(Date.now() / 1000));
      });
      // The modal closed after a successful publish.
      expect(screen.queryByTestId('group-poll-question')).toBeNull();
    });

    it('hides the poll button for a non-member without write access', async () => {
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
      await screen.findByTestId('group-join-bar');
      expect(screen.queryByTestId('chat-poll-button')).toBeNull();
    });
  });

  describe('webxdc apps', () => {
    // Composer apps-button gating: only a member/admin (canWrite) gets the
    // "+" affordance — sharing an app publishes a kind-9, which a non-member
    // would have rejected the same way any other send is.
    it('shows the composer apps button for a member who can write', async () => {
      render(GroupChat, { props: { pointer } }); // beechat: ME is a member
      await waitFor(() => screen.getByTestId('group-chat-input'));
      expect(screen.getByTestId('chat-apps-button')).toBeTruthy();
    });

    // Session title enrichment (moved from GroupAppsBar into GroupChat, see
    // followup-1): the launch card's prominent line becomes the 9450
    // `document` tag, with the app name demoted to the secondary line.
    it('shows the fetched session title on the launch card', async () => {
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'webxdcchat' } } });
      const launchButton = await screen.findByText('Open app');
      const card = launchButton.closest('div');
      await waitFor(() => expect(card?.textContent).toContain('Meeting notes'));
      expect(card?.textContent).toContain('Pad');
    });

    // followup-1 fix: a freshly-shared pad has zero 9450 history at open
    // time (the one-shot backfill above finds nothing for `session-live-1`),
    // and nothing previously re-triggered that backfill once the first edit
    // landed. The new live subscription (mounted unconditionally, not gated
    // on sessionKey) must pick this up without a reload.
    it('updates the launch card title from a live 9450 edit with no prior backfill', async () => {
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'livetitlechat' } } });
      const launchButton = await screen.findByText('Open app');
      const card = launchButton.closest('div');
      // No backfill history: the title line hasn't appeared yet.
      expect(card?.textContent).not.toContain('My Title');

      await waitFor(() => expect(liveTitleSubjectHolder.value).toBeTruthy());
      const subject = /** @type {any} */ (liveTitleSubjectHolder.value);
      subject.next({
        kind: 9450,
        tags: [
          ['h', 'livetitlechat'],
          ['i', 'session-live-1'],
          ['document', 'My Title']
        ]
      });

      await waitFor(() => expect(card?.textContent).toContain('My Title'));
    });

    // Composer text becomes the share message (followup-2): the timeline
    // composer's own draft, not the app's bare url, when the reader typed
    // something before opening the picker.
    it('sends the composer draft as the share message and clears it on success', async () => {
      render(GroupChat, { props: { pointer } }); // beechat: ME is a member
      const input = await screen.findByTestId('group-chat-input');
      await typeIntoEditor(input, 'here is the pad for today');

      await fireEvent.click(screen.getByTestId('chat-apps-button'));
      const row = await screen.findByTestId('webxdc-app-picker-row');
      await fireEvent.click(row);

      await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
      expect(publishMock.mock.calls[0][0].content).toBe('here is the pad for today');
      expect(screen.getByTestId('group-chat-input').textContent).toBe('');
    });

    // The clear-on-success in shareApp is conditional (`text === draft`), not
    // unconditional: the publish is async, so typing a NEW message while the
    // OLD draft's share is still in flight must survive that old publish
    // resolving after the fact.
    it('does not clobber a new draft typed while an earlier share publish is still in flight', async () => {
      /** @type {(value: any) => void} */
      let resolvePublish = () => {};
      publishMock.mockReturnValueOnce(
        new Promise((resolve) => {
          resolvePublish = resolve;
        })
      );
      render(GroupChat, { props: { pointer } });
      const input = /** @type {HTMLInputElement} */ (await screen.findByTestId('group-chat-input'));
      await typeIntoEditor(input, 'here is the pad for today');

      await fireEvent.click(screen.getByTestId('chat-apps-button'));
      const row = await screen.findByTestId('webxdc-app-picker-row');
      await fireEvent.click(row);

      // The share publish is still pending (mockReturnValueOnce above) — type
      // something new before it resolves.
      await typeIntoEditor(input, 'new message while sharing');

      resolvePublish({ ok: true });
      // publishMock's call count is already 1 the instant it's invoked with
      // the pending promise — waiting on it proves nothing about whether the
      // *resolution* has been processed yet. Wait for the stage that only
      // mounts once shareApp's continuation (eventStore.add, activeSession,
      // then the conditional text clear, all in the same synchronous
      // continuation) has actually run.
      await screen.findByTestId('group-app-stage-stub');

      expect(input.textContent).toBe('new message while sharing');
    });

    it('keeps the composer draft when the share publish fails', async () => {
      publishMock.mockResolvedValueOnce({ ok: false, message: 'blocked: unknown member' });
      render(GroupChat, { props: { pointer } });
      const input = await screen.findByTestId('group-chat-input');
      await typeIntoEditor(input, 'draft survives failure');

      await fireEvent.click(screen.getByTestId('chat-apps-button'));
      const row = await screen.findByTestId('webxdc-app-picker-row');
      await fireEvent.click(row);

      await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
      expect(screen.getByTestId('group-chat-input').textContent).toBe('draft survives failure');
    });

    it('hides the composer apps button for a non-member without write access', async () => {
      // openchat: authenticated but not a member — join bar, no composer at
      // all, so no apps button either.
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
      await screen.findByTestId('group-join-bar');
      expect(screen.queryByTestId('chat-apps-button')).toBeNull();
    });

    // The export handoff, end to end through GroupChat's own state (pendingExport,
    // the dialog, publishExport): launch a shared app from the timeline, trigger
    // its (stubbed) stage's onShareText, then publish as an article and check the
    // create-route URL. GroupAppStage itself is stubbed (see the mock above) —
    // its own sendToChat/host wiring is covered by webxdc-host.test.js and
    // group-app-stage.svelte.test.js.
    it('turns a launched app share into an article-publish handoff via the create route', async () => {
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'webxdcchat' } } });

      const launchButton = await screen.findByText('Open app');
      await fireEvent.click(launchButton);

      const shareButton = await screen.findByTestId('stage-stub-share');
      await fireEvent.click(shareButton);

      const articleButton = await screen.findByText('As article');
      await fireEvent.click(articleButton);

      // Opening the session also syncs ?app= into the URL via goto, so pick
      // the create-route navigation out instead of asserting a lone call.
      const url = vi
        .mocked(goto)
        .mock.calls.map((c) => c[0])
        .find((u) => String(u).includes('/create/article?'));
      expect(url).toBeTruthy();
      expect(url).toContain('prefill=webxdc');
    });

    // Issue "Fix layout issues in pad app": while a session is open the chat
    // body (timeline, disclosure line, composer) steps aside so the pad gets
    // the full channel height — no more nested scrollbars and no disabled
    // composer wasting space under the pad.
    it('an open app session takes over the channel body and hides the chat until closed', async () => {
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'webxdcchat' } } });

      const launchButton = await screen.findByText('Open app');
      await fireEvent.click(launchButton);
      await screen.findByTestId('group-app-stage-stub');
      expect(screen.getByTestId('group-chat-body').className).toContain('hidden');

      await fireEvent.click(screen.getByTestId('stage-stub-close'));
      await waitFor(() =>
        expect(screen.getByTestId('group-chat-body').className).not.toContain('hidden')
      );
    });

    it('reflects the open session in the URL and clears it again on close', async () => {
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'webxdcchat' } } });

      const launchButton = await screen.findByText('Open app');
      await fireEvent.click(launchButton);
      await screen.findByTestId('group-app-stage-stub');
      const openCall = vi
        .mocked(goto)
        .mock.calls.map((c) => String(c[0]))
        .find((u) => u.includes('app=session-export-1'));
      expect(openCall).toBeTruthy();

      await fireEvent.click(screen.getByTestId('stage-stub-close'));
      const lastCall = String(vi.mocked(goto).mock.calls.at(-1)?.[0]);
      expect(lastCall).not.toContain('app=');
    });

    // Deep link / open-in-new-tab target: a fresh mount with ?app=<sessionId>
    // auto-opens that session once its share event arrives on the timeline.
    it('opens the session referenced by an ?app= URL parameter once its share arrives', async () => {
      window.history.replaceState(null, '', '/?app=session-export-1');
      try {
        render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'webxdcchat' } } });
        await screen.findByTestId('group-app-stage-stub');
        expect(screen.getByTestId('group-chat-body').className).toContain('hidden');
      } finally {
        window.history.replaceState(null, '', '/');
      }
    });
  });

  // NIP-29 moderation: admins remove others' chat messages via kind 9005
  // (delete-event) published to the group relay; the row disappears locally
  // without waiting for the relay to actually drop the event.
  describe('moderation', () => {
    /** The rendered text contents of every message bubble. @param {HTMLElement} container */
    const bubbleTexts = (container) =>
      [...container.querySelectorAll('[data-testid="ncr-content"]')].map((el) => el.textContent);

    it('deletes a selection with one confirmed 9005 and leaves selection mode', async () => {
      const { container } = render(GroupChat, {
        props: { pointer: { relay: GROUP_RELAY, id: 'adminchat' } }
      });
      await waitFor(() => expect(bubbleTexts(container)).toContain('more spam'));
      const row = /** @type {HTMLElement} */ (
        container.querySelector(`[data-message-id="${adminChatMessage2.id}"]`)
      );
      await fireEvent.click(within(row).getByTestId('chat-message-select'));
      expect((await screen.findByTestId('chat-selection-bar')).textContent).toContain('1 selected');
      // the composer makes room for the bar
      expect(screen.queryByTestId('group-chat-input')).toBeNull();
      await fireEvent.click(screen.getByTestId('chat-selection-delete'));
      await fireEvent.click(await screen.findByTestId('group-message-delete-confirm'));
      await waitFor(() => {
        const deletion = publishMock.mock.calls.map(([e]) => e).find((e) => e?.kind === 9005);
        expect(deletion?.tags).toEqual(expect.arrayContaining([['e', adminChatMessage2.id]]));
      });
      await waitFor(() => expect(screen.queryByTestId('chat-selection-bar')).toBeNull());
      expect(bubbleTexts(container)).not.toContain('more spam');
      // later tests look for "a 9005" in the shared publish log
      publishMock.mockClear();
    });

    it('lets an admin delete another member’s message with a confirmed 9005 to the group relay', async () => {
      const { container } = render(GroupChat, {
        props: { pointer: { relay: GROUP_RELAY, id: 'adminchat' } }
      });
      await waitFor(() => expect(bubbleTexts(container)).toContain('spam in the admin channel'));
      await fireEvent.click(await screen.findByTestId('chat-message-delete'));
      // Two-step: the destructive publish only happens after the confirm.
      expect(publishMock.mock.calls.some(([e]) => e?.kind === 9005)).toBe(false);
      await fireEvent.click(await screen.findByTestId('group-message-delete-confirm'));
      await waitFor(() => {
        const deletion = publishMock.mock.calls.map(([e]) => e).find((e) => e?.kind === 9005);
        expect(deletion).toBeTruthy();
        expect(deletion.tags).toEqual(
          expect.arrayContaining([
            ['h', 'adminchat'],
            ['e', adminChatMessage.id]
          ])
        );
      });
      // The row is gone from the local timeline immediately.
      await waitFor(() =>
        expect(bubbleTexts(container)).not.toContain('spam in the admin channel')
      );
    });

    it('lets a plain member select and copy, but not delete', async () => {
      const writeText = vi.fn(() => Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      const { container } = render(GroupChat, { props: { pointer } });
      await waitFor(() => expect(bubbleTexts(container)).toContain('hello from armada'));
      await fireEvent.click((await screen.findAllByTestId('chat-message-select'))[0]);
      expect(screen.queryByTestId('chat-selection-delete')).toBeNull();
      await fireEvent.click(screen.getByTestId('chat-selection-copy'));
      expect(writeText).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(screen.queryByTestId('chat-selection-bar')).toBeNull());
    });

    it('offers no delete action to a plain member', async () => {
      const { container } = render(GroupChat, { props: { pointer } });
      await waitFor(() => expect(bubbleTexts(container)).toContain('hello from armada'));
      expect(screen.queryByTestId('chat-message-delete')).toBeNull();
    });

    it('hides a message the relay already served a 9005 for', async () => {
      const { container } = render(GroupChat, {
        props: { pointer: { relay: GROUP_RELAY, id: 'modchat' } }
      });
      await waitFor(() => expect(bubbleTexts(container)).toContain('this one stays'));
      expect(bubbleTexts(container)).not.toContain('about to be moderated away');
    });
  });

  // NIP-29 pinned messages: moderators publish kind 9010 (update-pin-list,
  // the WHOLE list) to the group relay; the list is read from the relay's
  // 39005 or the newest stored 9010 (groups/pins.js) and shown above the chat.
  describe('pinned messages', () => {
    // A published 9010 lands in the SHARED eventStore and would outrank the
    // relay's 39005 fixture in every later test here; drop them after each.
    afterEach(() => {
      for (const event of eventStore.getByFilters({ kinds: [9010], authors: [ME] })) {
        eventStore.remove(event);
      }
    });
    /** The rendered text contents of every message bubble. @param {HTMLElement} container */
    const bubbleTexts = (container) =>
      [...container.querySelectorAll('[data-testid="ncr-content"]')].map((el) => el.textContent);
    /** @param {HTMLElement} container @param {string} id */
    const pinButtonOf = (container, id) =>
      /** @type {HTMLElement | null} */ (
        container.querySelector(`[data-message-id="${id}"] [data-testid="chat-message-pin"]`)
      );

    it('a plain member sees the relay-served pin list above the chat and a marker on the row, nothing to click', async () => {
      const { container } = render(GroupChat, {
        props: { pointer: { relay: GROUP_RELAY, id: 'pinviewchat' } }
      });
      await waitFor(() => expect(bubbleTexts(container)).toContain('the pinned announcement'));
      const bar = await screen.findByTestId('pinned-bar');
      expect(bar.textContent).toContain('1 pinned');
      expect(bar.textContent).toContain('the pinned announcement');
      expect(
        container.querySelector(
          `[data-message-id="${pinViewMessage.id}"] [data-testid="chat-message-pinned"]`
        )
      ).not.toBeNull();
      expect(screen.queryByTestId('chat-message-pin')).toBeNull();
      await fireEvent.click(screen.getByTestId('pinned-bar-toggle'));
      expect(screen.getAllByTestId('pinned-bar-row')).toHaveLength(1);
      expect(screen.queryByTestId('pinned-bar-unpin')).toBeNull();
    });

    it('an admin pins a message: one 9010 carrying the WHOLE list, new pin first, to the group relay', async () => {
      const { container } = render(GroupChat, {
        props: { pointer: { relay: GROUP_RELAY, id: 'pinchat' } }
      });
      await waitFor(() => expect(bubbleTexts(container)).toContain('first pinnable note'));
      const bar = await screen.findByTestId('pinned-bar');
      expect(bar.textContent).toContain('1 pinned');
      // The already-pinned row's button is pressed, the other's is not.
      await waitFor(() =>
        expect(pinButtonOf(container, pinChatSecond.id)?.getAttribute('aria-pressed')).toBe('true')
      );
      expect(pinButtonOf(container, pinChatFirst.id)?.getAttribute('aria-pressed')).toBe('false');

      await fireEvent.click(/** @type {HTMLElement} */ (pinButtonOf(container, pinChatFirst.id)));
      await waitFor(() => {
        const update = publishMock.mock.calls.map(([e]) => e).find((e) => e?.kind === 9010);
        expect(update).toBeTruthy();
        expect(update.tags).toEqual([
          ['h', 'pinchat'],
          ['e', pinChatFirst.id],
          ['e', pinChatSecond.id],
          ['a', PIN_CHAT_MEETING]
        ]);
        expect(update.pubkey).toBe(ME);
      });
      // The bar follows the accepted 9010 at once, without waiting for a 39005.
      await waitFor(() =>
        expect(screen.getByTestId('pinned-bar').textContent).toContain('2 pinned')
      );
      expect(screen.getByTestId('pinned-bar-newest').textContent).toContain('first pinnable note');
      expect(pinButtonOf(container, pinChatFirst.id)?.getAttribute('aria-pressed')).toBe('true');
    });

    it('unpinning from the bar publishes the list without that message, and the bar goes away', async () => {
      const { container } = render(GroupChat, {
        props: { pointer: { relay: GROUP_RELAY, id: 'pinchat' } }
      });
      await waitFor(() => expect(bubbleTexts(container)).toContain('first pinnable note'));
      await screen.findByTestId('pinned-bar');
      await fireEvent.click(screen.getByTestId('pinned-bar-toggle'));
      await fireEvent.click(await screen.findByTestId('pinned-bar-unpin'));
      await waitFor(() => {
        const update = publishMock.mock.calls.map(([e]) => e).find((e) => e?.kind === 9010);
        expect(update).toBeTruthy();
        // the other client's addressable pin stays; only the message goes
        expect(update.tags).toEqual([
          ['h', 'pinchat'],
          ['a', PIN_CHAT_MEETING]
        ]);
      });
      await waitFor(() => expect(screen.queryByTestId('pinned-bar')).toBeNull());
      expect(pinButtonOf(container, pinChatSecond.id)?.getAttribute('aria-pressed')).toBe('false');
    });

    it('the pin button on a pinned row unpins it', async () => {
      const { container } = render(GroupChat, {
        props: { pointer: { relay: GROUP_RELAY, id: 'pinchat' } }
      });
      await waitFor(() => expect(bubbleTexts(container)).toContain('first pinnable note'));
      await waitFor(() =>
        expect(pinButtonOf(container, pinChatSecond.id)?.getAttribute('aria-pressed')).toBe('true')
      );
      await fireEvent.click(/** @type {HTMLElement} */ (pinButtonOf(container, pinChatSecond.id)));
      await waitFor(() => {
        const update = publishMock.mock.calls.map(([e]) => e).find((e) => e?.kind === 9010);
        expect(update?.tags).toEqual([
          ['h', 'pinchat'],
          ['a', PIN_CHAT_MEETING]
        ]);
      });
    });

    it('refuses the 26th pin with a hint and publishes nothing', async () => {
      const { showToast } = await import('$lib/helpers/toast');
      /** @type {any} */ (showToast).mockClear();
      const { container } = render(GroupChat, {
        props: { pointer: { relay: GROUP_RELAY, id: 'pincapchat' } }
      });
      await waitFor(() => expect(bubbleTexts(container)).toContain('one too many'));
      await waitFor(() => expect(pinButtonOf(container, pinCapMessage.id)).not.toBeNull());
      await fireEvent.click(/** @type {HTMLElement} */ (pinButtonOf(container, pinCapMessage.id)));
      await waitFor(() =>
        expect(showToast).toHaveBeenCalledWith(
          'At most 25 pinned messages per channel. Unpin one first.',
          'warning'
        )
      );
      expect(publishMock.mock.calls.some(([e]) => e?.kind === 9010)).toBe(false);
    });

    it('a relay refusal of the pin change tells the user and keeps the list', async () => {
      const { showToast } = await import('$lib/helpers/toast');
      /** @type {any} */ (showToast).mockClear();
      publishMock.mockResolvedValueOnce({ ok: false, message: 'restricted: not a moderator' });
      const { container } = render(GroupChat, {
        props: { pointer: { relay: GROUP_RELAY, id: 'pinchat' } }
      });
      await waitFor(() => expect(bubbleTexts(container)).toContain('first pinnable note'));
      await waitFor(() => expect(pinButtonOf(container, pinChatFirst.id)).not.toBeNull());
      await fireEvent.click(/** @type {HTMLElement} */ (pinButtonOf(container, pinChatFirst.id)));
      await waitFor(() =>
        expect(showToast).toHaveBeenCalledWith('The relay refused the pin change', 'error')
      );
      expect(screen.getByTestId('pinned-bar').textContent).toContain('1 pinned');
    });
  });

  // A relay on another port is another relay, so the label has to carry it —
  // found by mutation: with a portless fixture, `hostname` and `host` read the
  // same and the test above could not tell them apart.
  it('keeps the port in the host it names', async () => {
    render(GroupChat, {
      props: { pointer: { relay: 'wss://groups.example.com:8443/', id: 'beechat' } }
    });
    const link = await screen.findByTestId('group-host-link');
    expect(link.textContent).toContain('groups.example.com:8443');
  });

  // Message deep links (issue: link to a specific message inside a room).
  describe('message anchor + copy link', () => {
    it('highlights the anchored timeline message once it renders', async () => {
      const { container } = render(GroupChat, {
        props: { pointer, anchorMessageId: chatEvent.id }
      });
      await waitFor(
        () => {
          const row = container.querySelector(`[data-message-id="${chatEvent.id}"]`);
          expect(row?.classList.contains('chat-message-highlight')).toBe(true);
        },
        // The anchor scroll settles behind a 400ms debounce.
        { timeout: 3000 }
      );
    });

    it('opens the thread panel when the anchored message is a folded reply', async () => {
      const { container } = render(GroupChat, {
        props: { pointer, anchorMessageId: firstReply.id }
      });
      // firstReply hangs off chatEvent, so it never renders in the main
      // timeline — the anchor must open its thread and highlight it there.
      await waitFor(
        () => {
          const row = container.querySelector(`[data-message-id="${firstReply.id}"]`);
          expect(row?.classList.contains('chat-message-highlight')).toBe(true);
        },
        { timeout: 3000 }
      );
    });

    it('copies a channel+message deep link from the row affordance', async () => {
      const writeText = vi.fn((/** @type {string} */ _url) => Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true
      });
      const { container } = render(GroupChat, { props: { pointer } });
      await waitFor(() => {
        expect(
          container.querySelector(
            `[data-message-id="${chatEvent.id}"] [data-testid="message-copy-link"]`
          )
        ).not.toBeNull();
      });
      await fireEvent.click(
        /** @type {Element} */ (
          container.querySelector(
            `[data-message-id="${chatEvent.id}"] [data-testid="message-copy-link"]`
          )
        )
      );
      const url = String(writeText.mock.calls[0]?.[0]);
      expect(url).toContain('channel=beechat');
      expect(url).toContain(`message=${chatEvent.id}`);
    });
  });
  // Issue 532c9210: a group that only surfaces through the personal kind-10009
  // list (joined from Armada, pasted by address) had no way OUT of the rail —
  // Leave is a roster action and the settings sheet is admin-only. "Remove
  // from my list" is Armada's "remove server": it rewrites MY 10009 and
  // touches nothing on the group relay. Its inverse keeps it reversible.
  // The channel header is chrome like the Concord channel header next door:
  // btn-sm buttons with icons from the icon set. It was btn-xs with a text
  // "⚙" glyph and a shrunken "Verlassen" (laoc, 2026-09-29).
  describe('header chrome', () => {
    it('uses btn-sm buttons and the settings icon, no glyph', async () => {
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'adminchat' } } });
      const settings = await screen.findByTestId('group-settings-open');
      const header = /** @type {HTMLElement} */ (settings.closest('header'));
      expect(settings.className).toContain('btn-sm');
      expect(settings.textContent).not.toContain('⚙');
      expect(settings.getAttribute('aria-label')).toBeTruthy();
      expect(header.querySelectorAll('.btn-xs')).toHaveLength(0);
    });
  });

  describe('channel navigation (design 1a)', () => {
    it('renders no breadcrumb without an onBack (standalone /groups route)', async () => {
      render(GroupChat, { props: { pointer } });
      await screen.findByTestId('group-name');
      expect(screen.queryByTestId('group-chat-breadcrumb')).toBeNull();
    });

    it('renders a "Channels" breadcrumb above the title that calls onBack', async () => {
      const onBack = vi.fn();
      render(GroupChat, { props: { pointer, onBack } });
      const crumb = await screen.findByTestId('group-chat-breadcrumb');
      expect(crumb.textContent).toContain('Channels');
      expect(crumb.getAttribute('aria-label')).toBe('Back to the channel list');
      expect(crumb.className).toContain('btn');
      // Above the title, in document order.
      const title = screen.getByTestId('group-name');
      expect(crumb.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      await fireEvent.click(crumb);
      expect(onBack).toHaveBeenCalledTimes(1);
    });

    // QA K-new-5: the standalone /groups/<pointer> route had no meaningful
    // title. Only a host that asks (ownsDocumentTitle) gets one — inside a
    // community the layout titles the page.
    it('titles the document with the channel name only when asked', async () => {
      document.title = 'unchanged';
      const first = render(GroupChat, { props: { pointer } });
      await screen.findByTestId('group-name');
      expect(document.title).toBe('unchanged');
      first.unmount();

      render(GroupChat, { props: { pointer, ownsDocumentTitle: true } });
      const name = (await screen.findByTestId('group-name')).textContent?.trim() ?? '';
      expect(name).not.toBe('');
      await vi.waitFor(() => expect(document.title.startsWith(name)).toBe(true));
    });

    it('has no Leave button in the header for a member', async () => {
      render(GroupChat, { props: { pointer } });
      // beechat: ME is on the roster, so the menu entry shows once it answered.
      await screen.findByTestId('group-leave');
      const header = /** @type {HTMLElement} */ (
        screen.getByTestId('group-name').closest('header')
      );
      const headerButtons = [...header.querySelectorAll('button')].filter(
        (b) => !b.closest('.dropdown-content')
      );
      expect(headerButtons.some((b) => b.textContent?.trim() === 'Leave')).toBe(false);
      expect(screen.getByTestId('group-leave').closest('.dropdown-content')).toBeTruthy();
    });

    it('"Leave channel" sits last in the ⋯ menu, in red, and asks first', async () => {
      leaveCommunityMock.mockClear();
      render(GroupChat, { props: { pointer, communityPubkey: 'c'.repeat(64) } });
      await fireEvent.click(await screen.findByTestId('group-more-menu'));
      const item = await screen.findByTestId('group-leave');
      expect(item.textContent?.trim()).toBe('Leave channel');
      expect(item.className).toContain('text-error');
      const menu = /** @type {HTMLElement} */ (item.closest('ul'));
      const items = [...menu.querySelectorAll('li > button')];
      expect(items.at(-1)).toBe(item);

      await fireEvent.click(item);
      const dialog = await screen.findByTestId('group-leave-confirm');
      expect(dialog.textContent).toContain('Really leave this channel?');
      expect(dialog.textContent).toContain('You can join again later.');
      expect(publishMock).not.toHaveBeenCalled();

      // Cancel closes without leaving.
      await fireEvent.click(within(dialog).getByText('Cancel'));
      await waitFor(() => expect(screen.queryByTestId('group-leave-confirm')).toBeNull());
      expect(publishMock).not.toHaveBeenCalled();

      // Confirm sends the 9022.
      await fireEvent.click(screen.getByTestId('group-leave'));
      const action = await screen.findByTestId('group-leave-confirm-action');
      expect(action.textContent?.trim()).toBe('Leave channel');
      await fireEvent.click(action);
      await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
      const sent = publishMock.mock.calls[0][0];
      expect(sent.kind).toBe(9022);
      await waitFor(() => expect(screen.queryByTestId('group-leave-confirm')).toBeNull());
      // A plain channel leaves only the channel — the community follow stays.
      expect(leaveCommunityMock).not.toHaveBeenCalled();
    });

    // The community's ROOT group is its membership: leaving it leaves the
    // community, and the entry + confirm must say so (same 9022 underneath).
    // Final review 2 I1: and it really leaves — the 9022 to the root AND the
    // community unfollow (kind 30000), so it drops out of the rail.
    it('on the community root, the entry and confirm say "Leave community"', async () => {
      leaveCommunityMock.mockClear();
      const communityPubkey = 'c'.repeat(64);
      render(GroupChat, { props: { pointer, isCommunityRoot: true, communityPubkey } });
      await fireEvent.click(await screen.findByTestId('group-more-menu'));
      const item = await screen.findByTestId('group-leave');
      expect(item.textContent?.trim()).toBe('Leave community');

      await fireEvent.click(item);
      const dialog = await screen.findByTestId('group-leave-confirm');
      expect(dialog.textContent).toContain('Really leave this community?');
      expect(dialog.textContent).toContain(
        "You won't be a member any more, you also leave all of the community's channels, and it disappears from your list."
      );
      expect(dialog.textContent).not.toContain('Really leave this channel?');
      const action = screen.getByTestId('group-leave-confirm-action');
      expect(action.textContent?.trim()).toBe('Leave community');
      expect(publishMock).not.toHaveBeenCalled();

      await fireEvent.click(action);
      await waitFor(() => expect(publishMock).toHaveBeenCalledTimes(1));
      expect(publishMock.mock.calls[0][0].kind).toBe(9022);
      await waitFor(() => expect(leaveCommunityMock).toHaveBeenCalledWith(communityPubkey));
    });

    it('offers no leave entry to a non-member', async () => {
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
      await screen.findByTestId('group-join');
      expect(screen.queryByTestId('group-leave')).toBeNull();
    });
  });

  describe('my-list menu', () => {
    // Replaceable: each seed must be NEWER than anything the store already
    // holds for ME — including the list the component itself signs at
    // wall-clock time in the remove test — or the store keeps the old list
    // and the menu shows the wrong action.
    let listStamp = Math.floor(Date.now() / 1000) + 3600;
    /** @param {string[][]} tags */
    function seedMyList(tags) {
      listStamp += 1;
      eventStore.add(signWith({ kind: 10009, tags, created_at: listStamp }, MY_SK));
    }

    // pyramid edufeed-v1.26: leaving the root takes me off the channels
    // below it too, so they leave my kind-10009 list together with the root.
    it('leaving the community root also drops its channels from my list, and nothing else', async () => {
      leaveCommunityMock.mockClear();
      publishOptimisticMock.mockClear();
      const ENDPOINT = 'wss://groups.example.com/c/beechat';
      seedMyList([
        ['group', 'beechat', GROUP_RELAY],
        ['group', 'channel-a', ENDPOINT],
        ['group', 'elsewhere', GROUP_RELAY],
        ['r', GROUP_RELAY]
      ]);
      // The channels are looked up BEFORE the leave goes out: afterwards the
      // relay no longer shows me the metadata of a hidden channel.
      const lookedUp = () =>
        requestCalls.some((f) => f?.kinds?.[0] === 39000 && f['#d']?.includes('elsewhere'));
      /** @type {boolean | undefined} */
      let lookedUpBeforeLeave;
      const publishImpl = publishMock.getMockImplementation();
      publishMock.mockImplementation((/** @type {any} */ event) => {
        if (event?.kind === 9022) lookedUpBeforeLeave = lookedUp();
        return publishImpl?.(event);
      });
      render(GroupChat, {
        props: { pointer, isCommunityRoot: true, communityPubkey: 'c'.repeat(64) }
      });
      await fireEvent.click(await screen.findByTestId('group-more-menu'));
      await fireEvent.click(await screen.findByTestId('group-leave'));
      await fireEvent.click(await screen.findByTestId('group-leave-confirm-action'));

      await waitFor(() => expect(publishOptimisticMock).toHaveBeenCalled());
      publishMock.mockImplementation(/** @type {any} */ (publishImpl));
      expect(lookedUpBeforeLeave).toBe(true);
      const listEvent = publishOptimisticMock.mock.calls
        .map((c) => c[0])
        .find((e) => e.kind === 10009);
      const groups = listEvent.tags
        .filter((/** @type {string[]} */ t) => t[0] === 'group')
        .map((/** @type {string[]} */ t) => t[1]);
      expect(groups).toEqual(['elsewhere']);
    });

    it('offers "Remove from my list" for a listed group and rewrites only the 10009', async () => {
      seedMyList([
        ['group', 'beechat', GROUP_RELAY],
        ['group', 'other', GROUP_RELAY],
        ['r', GROUP_RELAY]
      ]);
      render(GroupChat, { props: { pointer } });
      await fireEvent.click(await screen.findByTestId('group-more-menu'));
      const remove = await screen.findByTestId('group-list-remove');
      expect(screen.queryByTestId('group-list-add')).toBeNull();
      // QA C6: says what it does, inside the item (part of its name).
      expect(within(remove).getByTestId('group-list-remove-hint').textContent).toBe(
        'The channel stays, you stay a member.'
      );
      await fireEvent.click(remove);

      await waitFor(() => expect(publishOptimisticMock).toHaveBeenCalledTimes(1));
      const listEvent = publishOptimisticMock.mock.calls[0][0];
      expect(listEvent.kind).toBe(10009);
      expect(listEvent.pubkey).toBe(ME);
      expect(listEvent.tags).not.toContainEqual(['group', 'beechat', GROUP_RELAY]);
      // The other entry and the host survive: this is a pointer drop, not a wipe.
      expect(listEvent.tags).toContainEqual(['group', 'other', GROUP_RELAY]);
      expect(listEvent.tags).toContainEqual(['r', GROUP_RELAY]);
      // Non-destructive: nothing goes to the group relay (no 9022 leave).
      expect(publishMock).not.toHaveBeenCalled();
      // And the menu flips to the inverse once the store holds a list
      // without beechat (the real publishEventOptimistic adds the signed one;
      // the mock here does not, so seed its content directly).
      seedMyList(listEvent.tags);
      await waitFor(() => expect(screen.getByTestId('group-list-add')).toBeTruthy());
    });

    // Smoke test 2026-10-08: hiding belongs with leaving, not above
    // "Schedule a meeting" — its own section right before the red entry.
    it('sits in its own section after "Schedule a meeting" and right above "Leave channel"', async () => {
      seedMyList([['group', 'beechat', GROUP_RELAY]]);
      render(GroupChat, { props: { pointer } });
      await fireEvent.click(await screen.findByTestId('group-more-menu'));
      const remove = await screen.findByTestId('group-list-remove');
      const schedule = await screen.findByTestId('group-meeting-schedule');
      const leave = await screen.findByTestId('group-leave');
      const menu = /** @type {HTMLElement} */ (remove.closest('ul'));
      const items = [...menu.querySelectorAll('li > button')];
      expect(items.indexOf(schedule)).toBeLessThan(items.indexOf(remove));
      expect(items.indexOf(remove)).toBe(items.length - 2);
      expect(items.at(-1)).toBe(leave);
      // Dividers: one above the hide entry, one above leave, none above the
      // content actions.
      expect(schedule.closest('li')?.className ?? '').not.toContain('border-t');
      expect(remove.closest('li')?.className).toContain('border-t');
      expect(leave.closest('li')?.className).toContain('border-t');
    });

    it('offers "Add to my list" for a group that is not listed', async () => {
      seedMyList([['group', 'other', GROUP_RELAY]]);
      render(GroupChat, { props: { pointer } });
      await fireEvent.click(await screen.findByTestId('group-more-menu'));
      const add = await screen.findByTestId('group-list-add');
      expect(screen.queryByTestId('group-list-remove')).toBeNull();
      // Says that this is no second join: I am a member already.
      expect(within(add).getByTestId('group-list-add-hint').textContent).toBe(
        'You are already a member. The channel then also shows in other Nostr apps.'
      );
      await fireEvent.click(add);

      await waitFor(() => expect(publishOptimisticMock).toHaveBeenCalledTimes(1));
      const listEvent = publishOptimisticMock.mock.calls[0][0];
      expect(listEvent.kind).toBe(10009);
      expect(listEvent.tags).toContainEqual(['group', 'beechat', GROUP_RELAY]);
      expect(listEvent.tags).toContainEqual(['group', 'other', GROUP_RELAY]);
      expect(publishMock).not.toHaveBeenCalled();
    });

    it('a non-member can still hide a listed group', async () => {
      seedMyList([['group', 'openchat', GROUP_RELAY]]);
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
      // Not on openchat's roster -> Join shows, but the way out of the list stays.
      await screen.findByTestId('group-join');
      await fireEvent.click(screen.getByTestId('group-more-menu'));
      expect(await screen.findByTestId('group-list-remove')).toBeTruthy();
    });

    // A list entry reads as membership in other clients (Armada shows a
    // composer the relay then refuses), so a non-member gets Join, not "add".
    it('offers no "add" to a non-member: Join is the way into the list', async () => {
      seedMyList([['group', 'other', GROUP_RELAY]]);
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'openchat' } } });
      await screen.findByTestId('group-join');
      await fireEvent.click(screen.getByTestId('group-more-menu'));
      await screen.findByTestId('group-copy-link');
      expect(screen.queryByTestId('group-list-add')).toBeNull();
      expect(screen.queryByTestId('group-list-remove')).toBeNull();
    });

    // One channel, two addresses: listed under the community's /c endpoint
    // (or by another client under the flat host) is still "in my list".
    it('counts an entry under the /c/<rootId> address as listed', async () => {
      seedMyList([['group', 'beechat', `${GROUP_RELAY.replace(/\/$/, '')}/c/root1234`]]);
      render(GroupChat, { props: { pointer } });
      await fireEvent.click(await screen.findByTestId('group-more-menu'));
      expect(await screen.findByTestId('group-list-remove')).toBeTruthy();
      expect(screen.queryByTestId('group-list-add')).toBeNull();
    });

    it('shows no list menu to an anonymous viewer', async () => {
      activeUserHolder.current = null;
      render(GroupChat, { props: { pointer } });
      await screen.findByTestId('group-name');
      expect(screen.queryByTestId('group-more-menu')).toBeNull();
    });
  });

  // NIP-29 live audio/video: a group whose 39000 carries the bare `livekit`
  // tag gets a call button in the header; the call itself renders in the
  // stage slot (where a shared webxdc app would), hiding the chat body.
  describe('NIP-29 live audio/video', () => {
    const callPointer = { relay: GROUP_RELAY, id: 'callchat' };
    const inCallHere = () => {
      groupCallHolder.state = {
        activeKey: `callchat@${GROUP_RELAY}`,
        phase: 'ready',
        error: null,
        serverUrl: 'wss://livekit.example',
        token: 'jwt-1',
        stageHidden: false,
        connected: true
      };
    };

    it('shows no call button for a group without the livekit tag', async () => {
      render(GroupChat, { props: { pointer } });
      await screen.findByTestId('group-name');
      expect(screen.queryByTestId('group-call-join')).toBeNull();
    });

    it('shows the call button for an AV group and asks the call store to join with pointer + user', async () => {
      render(GroupChat, { props: { pointer: callPointer } });
      const button = await screen.findByTestId('group-call-join');
      await fireEvent.click(button);
      expect(joinGroupCallMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'callchat', relay: GROUP_RELAY }),
        expect.objectContaining({ pubkey: ME }),
        // For the app-level dock: what to show, and where "back" goes.
        expect.objectContaining({ title: 'Call Chat', href: expect.any(String) })
      );
    });

    // A member who came in by a guest link (CallLanding hands over): the
    // lobby opens as if the call button had been clicked — once.
    it('opens the join lobby by itself when the guest link page asked for it', async () => {
      const { requestJoinOnOpen } = await import('$lib/groups/call-join-on-open.js');
      requestJoinOnOpen(callPointer);
      render(GroupChat, { props: { pointer: callPointer } });
      await vi.waitFor(() => expect(joinGroupCallMock).toHaveBeenCalledTimes(1));
      expect(joinGroupCallMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'callchat', relay: GROUP_RELAY }),
        expect.objectContaining({ pubkey: ME }),
        expect.objectContaining({ title: 'Call Chat' })
      );
    });

    it('does not join by itself without that request', async () => {
      render(GroupChat, { props: { pointer: callPointer } });
      await screen.findByTestId('group-call-join');
      expect(joinGroupCallMock).not.toHaveBeenCalled();
    });

    // User test 2026-10-13: a second tab of the channel showed only the
    // camera button with "1" — nothing said the "1" was me. The relay's
    // 39004 lists my pubkey: the button says so, and still joins on click
    // (a deliberate second seat stays possible).
    describe('a second tab of a call I am already in', () => {
      it('says so on the join button when the relay lists me and this tab is not in the call; a click still joins', async () => {
        groupCallHolder.participants = [OTHER, ME];
        render(GroupChat, { props: { pointer: callPointer } });
        const button = await screen.findByTestId('group-call-join');
        const hint = screen.getByTestId('group-call-in-other-tab');
        expect(button.contains(hint)).toBe(true);
        expect(hint.textContent).toContain('You are in this call in another tab');
        expect(button.getAttribute('title')).toBe('Join here anyway');
        expect(button.getAttribute('aria-label')).toBe('Join here anyway');
        await fireEvent.click(button);
        expect(joinGroupCallMock).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'callchat', relay: GROUP_RELAY }),
          expect.objectContaining({ pubkey: ME }),
          expect.anything()
        );
      });

      it('says nothing when the relay lists only others, or while this tab is in the call itself', async () => {
        groupCallHolder.participants = [OTHER];
        const first = render(GroupChat, { props: { pointer: callPointer } });
        await screen.findByTestId('group-call-join');
        expect(screen.queryByTestId('group-call-in-other-tab')).toBeNull();
        first.unmount();
        groupCallHolder.participants = [OTHER, ME];
        inCallHere();
        groupCallHolder.state.phase = 'requesting';
        groupCallHolder.state.connected = false;
        render(GroupChat, { props: { pointer: callPointer } });
        expect(await screen.findByTestId('group-call-status')).toBeTruthy();
        expect(screen.queryByTestId('group-call-in-other-tab')).toBeNull();
      });

      it('yields to the resume offer after a reload (the note names this tab, not another)', async () => {
        sessionStorage.setItem(
          'edufeed:call-resume',
          JSON.stringify({
            pointer: { id: 'callchat', relay: GROUP_RELAY },
            title: 'Standup',
            href: null,
            code: null,
            at: Date.now()
          })
        );
        groupCallHolder.participants = [ME];
        try {
          render(GroupChat, { props: { pointer: callPointer } });
          await screen.findByTestId('group-call-resume');
          expect(screen.queryByTestId('group-call-in-other-tab')).toBeNull();
        } finally {
          sessionStorage.removeItem('edufeed:call-resume');
        }
      });
    });

    it('shows the live participant count from the relay-published kind 39004', async () => {
      groupCallHolder.participants = [OTHER, ME];
      render(GroupChat, { props: { pointer: callPointer } });
      const button = await screen.findByTestId('group-call-join');
      expect(button.textContent).toContain('2');
    });

    // The header button names what a click does (laoc, 2026-10-02: it said
    // "Join call" while nobody was in one).
    describe('call button wording', () => {
      const label = async () => {
        const button = await screen.findByTestId('group-call-join');
        return [button.getAttribute('aria-label'), button.getAttribute('title')];
      };

      it('no call running: "Start call"', async () => {
        groupCallHolder.participants = [];
        render(GroupChat, { props: { pointer: callPointer } });
        expect(await label()).toEqual(['Start call', 'Start call']);
      });

      it('a call running without me: join it, with the count', async () => {
        groupCallHolder.participants = [OTHER];
        render(GroupChat, { props: { pointer: callPointer } });
        expect(await label()).toEqual(['Join the running call (1)', 'Join the running call (1)']);
      });

      // QA 2026-10-02 C7: with the stage on screen the header icon said
      // "Leave call" and duplicated the red button right below it —
      // accidental hang-ups. Design 1d ("Bühne") goes further: the channel
      // header leaves the page with the stage on it; the stage's own title
      // pill carries the way back, and only its red button leaves.
      it('in it with the stage on screen: no channel header at all, the stage carries the way back', async () => {
        inCallHere();
        groupCallHolder.participants = [ME];
        const onBack = vi.fn();
        render(GroupChat, { props: { pointer: callPointer, onBack } });
        const stage = await screen.findByTestId('group-call-stage-stub');
        expect(screen.queryByTestId('group-call-join')).toBeNull();
        expect(screen.queryByTestId('group-call-status')).toBeNull();
        expect(screen.queryByTestId('group-name')).toBeNull();
        expect(screen.queryByTestId('group-chat-breadcrumb')).toBeNull();
        expect(screen.queryByTestId('group-more-menu')).toBeNull();
        await fireEvent.click(screen.getByTestId('group-call-stage-stub-back'));
        expect(onBack).toHaveBeenCalledTimes(1);
        expect(leaveGroupCallMock).not.toHaveBeenCalled();
        // The room: the box the stage and the chat column share, in the
        // page's own colors (no dark scope).
        expect(stage.parentElement?.classList.contains('bg-base-200')).toBe(true);
        expect(stage.parentElement?.classList.contains('call-stage')).toBe(false);
      });

      it('the header is back the moment the stage steps aside or the call is only requesting', async () => {
        inCallHere();
        groupCallHolder.state.stageHidden = true;
        const { unmount } = render(GroupChat, { props: { pointer: callPointer } });
        await screen.findByTestId('group-name');
        expect(screen.queryByTestId('group-call-stage-stub')).toBeNull();
        unmount();
        groupCallHolder.state.stageHidden = false;
        groupCallHolder.state.phase = 'requesting';
        groupCallHolder.state.connected = false;
        render(GroupChat, { props: { pointer: callPointer } });
        await screen.findByTestId('group-call-pending');
        expect(screen.getByTestId('group-name')).toBeTruthy();
      });

      it('in it while the call view shows the requesting state: still a status', async () => {
        inCallHere();
        groupCallHolder.state.phase = 'requesting';
        groupCallHolder.state.connected = false;
        render(GroupChat, { props: { pointer: callPointer } });
        expect(await screen.findByTestId('group-call-status')).toBeTruthy();
        expect(screen.queryByTestId('group-call-join')).toBeNull();
      });

      // Task 15 review: "Du bist im Anruf" is untrue once the call failed or
      // ended — the header offers the call again instead.
      it.each(['error', 'ended'])(
        'in it while the call view shows the %s state: no "in the call" status',
        async (phase) => {
          inCallHere();
          groupCallHolder.state.phase = /** @type {any} */ (phase);
          groupCallHolder.state.connected = false;
          groupCallHolder.participants = [];
          render(GroupChat, { props: { pointer: callPointer } });
          const button = await screen.findByTestId('group-call-join');
          expect(screen.queryByTestId('group-call-status')).toBeNull();
          expect(button.getAttribute('aria-label')).toBe('Start call');
          expect(button.getAttribute('aria-pressed')).toBe('false');
        }
      );

      it('in it while popped out: "Show call" brings the window back, never leaves', async () => {
        inCallHere();
        popoutHolder.open = true;
        render(GroupChat, { props: { pointer: callPointer } });
        expect(await label()).toEqual(['Show call', 'Show call']);
        await fireEvent.click(screen.getByTestId('group-call-join'));
        expect(popoutHolder.popInCall).toHaveBeenCalledTimes(1);
        expect(leaveGroupCallMock).not.toHaveBeenCalled();
      });

      it('in it with the stage stepped aside: "Show call"', async () => {
        inCallHere();
        groupCallHolder.state.stageHidden = true;
        groupCallHolder.participants = [ME];
        render(GroupChat, { props: { pointer: callPointer } });
        expect(await label()).toEqual(['Show call', 'Show call']);
      });
    });

    // QA round 3 C6: only members start calls; a non-member of an open
    // channel may listen in on a running one.
    describe('non-member of an open AV channel', () => {
      const listenPointer = { relay: GROUP_RELAY, id: 'listenchat' };

      it('gets no call button while no call runs', async () => {
        groupCallHolder.participants = [];
        render(GroupChat, { props: { pointer: listenPointer } });
        await screen.findByTestId('group-join');
        expect(screen.queryByTestId('group-call-join')).toBeNull();
        expect(screen.queryByTestId('group-call-start')).toBeNull();
      });

      it('may listen in on a running call', async () => {
        groupCallHolder.participants = [OTHER];
        render(GroupChat, { props: { pointer: listenPointer } });
        await screen.findByTestId('group-join');
        const button = await screen.findByTestId('group-call-join');
        expect(button.getAttribute('aria-label')).toBe('Listen in (1)');
        await fireEvent.click(button);
        expect(joinGroupCallMock).toHaveBeenCalled();
      });
    });

    it('disables the call button for an anonymous viewer — a token needs a signer', async () => {
      activeUserHolder.current = null;
      render(GroupChat, { props: { pointer: callPointer } });
      const button = /** @type {HTMLButtonElement} */ (
        await screen.findByTestId('group-call-join')
      );
      expect(button.disabled).toBe(true);
      // QA C5: the greyed button says why.
      expect(button.getAttribute('aria-label')).toBe('Log in to start a call');
      expect(button.getAttribute('title')).toBe('Log in to start a call');
    });

    // QA round 2 C5: a touch user never sees the tooltip — a visible
    // "Anmelden" sits next to the greyed icon and opens the login modal.
    it('offers a visible login button next to the greyed call icon when logged out', async () => {
      activeUserHolder.current = null;
      const { modalStore } = await import('$lib/stores/modal.svelte.js');
      const openModal = vi.spyOn(modalStore, 'openModal').mockImplementation(() => {});
      render(GroupChat, { props: { pointer: callPointer } });
      const login = await screen.findByTestId('group-call-login');
      expect(login.textContent.trim()).toBe('Log in');
      await fireEvent.click(login);
      expect(openModal).toHaveBeenCalledWith('login');
      openModal.mockRestore();
    });

    it('tells a logged-out visitor of a running call that a guest link works without an account', async () => {
      activeUserHolder.current = null;
      groupCallHolder.participants = ['b'.repeat(64)];
      render(GroupChat, { props: { pointer: callPointer } });
      const hint = await screen.findByTestId('group-call-anon-hint');
      expect(hint.textContent).toContain('guest link');
    });

    it('no guest-link hint without a running call, nor for a logged-in viewer', async () => {
      activeUserHolder.current = null;
      const anon = render(GroupChat, { props: { pointer: callPointer } });
      await screen.findByTestId('group-call-login');
      expect(screen.queryByTestId('group-call-anon-hint')).toBeNull();
      anon.unmount();
    });

    it('no login button for a logged-in viewer', async () => {
      render(GroupChat, { props: { pointer: callPointer } });
      await screen.findByTestId('group-call-join');
      expect(screen.queryByTestId('group-call-login')).toBeNull();
    });

    it('renders the call stage in place of the chat body while in a call here', async () => {
      inCallHere();
      render(GroupChat, { props: { pointer: callPointer } });
      const stage = await screen.findByTestId('group-call-stage-stub');
      expect(stage.textContent).toContain('Call Chat');
      expect(screen.getByTestId('group-chat-body').className).toContain('hidden');
      // The stage registers as on-screen so the app-level dock steps aside.
      expect(callViewMocks.registerCallStageView).toHaveBeenCalled();
    });

    it('leaving the channel keeps the call running (the dock takes over)', async () => {
      inCallHere();
      const { unmount } = render(GroupChat, { props: { pointer: callPointer } });
      await screen.findByTestId('group-call-stage-stub');
      unmount();
      expect(leaveGroupCallMock).not.toHaveBeenCalled();
    });

    it('the stage can step back to the chat without leaving the call', async () => {
      inCallHere();
      render(GroupChat, { props: { pointer: callPointer } });
      await screen.findByTestId('group-call-stage-stub');
      await fireEvent.click(screen.getByTestId('group-call-stage-stub-chat'));
      expect(callViewMocks.hideCallStage).toHaveBeenCalledTimes(1);
      expect(leaveGroupCallMock).not.toHaveBeenCalled();
    });

    it('with the stage stepped aside, the chat shows and the header button brings the call back', async () => {
      inCallHere();
      groupCallHolder.state.stageHidden = true;
      render(GroupChat, { props: { pointer: callPointer } });
      await screen.findByTestId('group-call-join');
      expect(screen.queryByTestId('group-call-stage-stub')).toBeNull();
      expect(screen.getByTestId('group-chat-body').className).toContain('contents');
      await fireEvent.click(screen.getByTestId('group-call-join'));
      expect(callViewMocks.showCallStage).toHaveBeenCalledTimes(1);
      expect(leaveGroupCallMock).not.toHaveBeenCalled();
    });

    describe('call pass invite probe', () => {
      beforeEach(() => {
        probeCallPassSupport.mockReset();
        probeCallPassSupport.mockResolvedValue(false);
      });

      it('resets passesSupported before re-probing on every pointer change, so a stale true never survives', async () => {
        probeCallPassSupport.mockResolvedValue(true);
        inCallHere();
        const { rerender } = render(GroupChat, { props: { pointer: callPointer } });
        await screen.findByTestId('group-call-stage-stub');
        await waitFor(() =>
          expect(screen.getByTestId('group-call-stage-stub-invite')).toBeTruthy()
        );

        // A pointer change re-runs the probe — while THIS one is still
        // pending, the previous channel's `true` must not leak through.
        /** @type {(value: boolean) => void} */
        let resolveProbe = () => {};
        probeCallPassSupport.mockReturnValueOnce(new Promise((r) => (resolveProbe = r)));
        await rerender({ pointer: { ...callPointer } });
        expect(screen.queryByTestId('group-call-stage-stub-invite')).toBeNull();

        resolveProbe(false);
        await waitFor(() =>
          expect(screen.queryByTestId('group-call-stage-stub-invite')).toBeNull()
        );
      });
    });

    describe('call chat tab', () => {
      it('shows Anruf-Chat / Kanal tabs while in the call here and switches to the call chat', async () => {
        inCallHere();
        groupCallHolder.state.stageHidden = true;
        render(GroupChat, { props: { pointer: callPointer } });
        await fireEvent.click(await screen.findByTestId('chat-tab-call'));
        expect(await screen.findByTestId('call-chat-panel', {}, { timeout: 3000 })).toBeTruthy();
        await fireEvent.click(screen.getByTestId('chat-tab-channel'));
        expect(screen.queryByTestId('call-chat-panel')).toBeNull();
      });

      it('opens on the call chat when the call here starts, and the channel tab then sticks', async () => {
        inCallHere();
        groupCallHolder.state.stageHidden = true;
        render(GroupChat, { props: { pointer: callPointer } });
        expect(await screen.findByTestId('call-chat-panel', {}, { timeout: 3000 })).toBeTruthy();
        expect(screen.getByTestId('chat-tab-call').getAttribute('aria-selected')).toBe('true');
        await fireEvent.click(screen.getByTestId('chat-tab-channel'));
        await waitFor(() => expect(screen.queryByTestId('call-chat-panel')).toBeNull());
        // Still in the call: nothing pulls the user back to the call chat.
        await new Promise((r) => setTimeout(r, 20));
        expect(screen.queryByTestId('call-chat-panel')).toBeNull();
        expect(screen.getByTestId('channel-chat-body').className).toContain('contents');
      });

      it('shows no tabs outside a call', async () => {
        render(GroupChat, { props: { pointer: callPointer } });
        await screen.findByTestId('group-name');
        expect(screen.queryByTestId('chat-tab-call')).toBeNull();
      });

      it('hides (not unmounts) the channel timeline/composer while the call chat tab is active', async () => {
        inCallHere();
        groupCallHolder.state.stageHidden = true;
        render(GroupChat, { props: { pointer: callPointer } });
        await fireEvent.click(await screen.findByTestId('chat-tab-channel'));
        const channelBody = await screen.findByTestId('channel-chat-body');
        expect(channelBody.className).toContain('contents');
        await fireEvent.click(await screen.findByTestId('chat-tab-call'));
        // Hidden via CSS, not removed — the wrapper stays in the DOM.
        expect(screen.getByTestId('channel-chat-body').className).toContain('hidden');
      });

      // Issue "notification dot for new messages": each tab says when the
      // other side moved on.
      it('dots the call chat tab while the call chat has unseen messages', async () => {
        const unreadMod = await import('$lib/groups/call-chat-unread.svelte.js');
        unreadMod.resetCallChatUnread();
        inCallHere();
        groupCallHolder.state.stageHidden = true;
        render(GroupChat, { props: { pointer: callPointer } });
        await fireEvent.click(await screen.findByTestId('chat-tab-channel'));
        const callTab = screen.getByTestId('chat-tab-call');
        expect(callTab.querySelector('[data-testid="call-chat-unread-dot"]')).toBeNull();
        unreadMod.noteCallChatReceived();
        await waitFor(() =>
          expect(callTab.querySelector('[data-testid="call-chat-unread-dot"]')).not.toBeNull()
        );
        expect(callTab.textContent).toContain('New messages in the call chat');
        unreadMod.resetCallChatUnread();
      });

      it('dots the channel tab for a new channel message from someone else while on the call chat', async () => {
        inCallHere();
        groupCallHolder.state.stageHidden = true;
        render(GroupChat, { props: { pointer: callPointer } });
        const channelTab = await screen.findByTestId('chat-tab-channel');
        await waitFor(() =>
          expect(screen.getByTestId('chat-tab-call').getAttribute('aria-selected')).toBe('true')
        );
        const later = Math.floor(Date.now() / 1000) + 60;
        // My own message is not news.
        eventStore.add(
          signWith(
            { kind: 9, content: 'von mir', created_at: later, tags: [['h', 'callchat']] },
            MY_SK
          )
        );
        await new Promise((r) => setTimeout(r, 20));
        expect(channelTab.querySelector('[data-testid="channel-unread-dot"]')).toBeNull();
        eventStore.add(
          signWith(
            { kind: 9, content: 'neu im Kanal', created_at: later + 1, tags: [['h', 'callchat']] },
            OTHER_SK
          )
        );
        await waitFor(() =>
          expect(channelTab.querySelector('[data-testid="channel-unread-dot"]')).not.toBeNull()
        );
        expect(channelTab.textContent).toContain('New messages in the channel');
        await fireEvent.click(channelTab);
        // The tabs move from the call panel's header row into the channel
        // tab's own row (one row of chrome either way): re-query.
        await waitFor(() =>
          expect(
            screen
              .getByTestId('chat-tab-channel')
              .querySelector('[data-testid="channel-unread-dot"]')
          ).toBeNull()
        );
        // Back on the call chat: what was seen stays seen.
        await fireEvent.click(screen.getByTestId('chat-tab-call'));
        await new Promise((r) => setTimeout(r, 20));
        expect(
          screen.getByTestId('chat-tab-channel').querySelector('[data-testid="channel-unread-dot"]')
        ).toBeNull();
      });

      it('resets to the channel tab when the call here ends', async () => {
        inCallHere();
        groupCallHolder.state.stageHidden = true;
        const { rerender } = render(GroupChat, { props: { pointer: callPointer } });
        await fireEvent.click(await screen.findByTestId('chat-tab-call'));
        expect(await screen.findByTestId('call-chat-panel', {}, { timeout: 3000 })).toBeTruthy();
        // The call ends here: isActiveFor(pointer) goes false reactively
        // when the channel's own pointer no longer matches the active call.
        await rerender({ pointer: { relay: GROUP_RELAY, id: 'elsewhere' } });
        await waitFor(() => expect(screen.queryByTestId('chat-tab-call')).toBeNull());
        expect(screen.queryByTestId('call-chat-panel')).toBeNull();
      });
    });

    // Wide screens: the chat opens BESIDE the stage (the call stays in
    // view); narrow screens keep switching between the two.
    describe('chat beside the call', () => {
      /** @param {boolean} wide */
      const stubViewport = (wide) =>
        vi.stubGlobal(
          'matchMedia',
          vi.fn(() => ({
            matches: wide,
            addEventListener() {},
            removeEventListener() {}
          }))
        );
      afterEach(() => vi.unstubAllGlobals());

      it('on a wide screen the chat button toggles the chat beside the stage', async () => {
        stubViewport(true);
        inCallHere();
        render(GroupChat, { props: { pointer: callPointer } });
        await fireEvent.click(await screen.findByTestId('group-call-stage-stub-chat'));
        expect(callViewMocks.toggleChatBeside).toHaveBeenCalledTimes(1);
        expect(callViewMocks.hideCallStage).not.toHaveBeenCalled();
      });

      it('on a narrow screen the chat button still steps to the chat', async () => {
        stubViewport(false);
        inCallHere();
        render(GroupChat, { props: { pointer: callPointer } });
        await fireEvent.click(await screen.findByTestId('group-call-stage-stub-chat'));
        expect(callViewMocks.hideCallStage).toHaveBeenCalledTimes(1);
        expect(callViewMocks.toggleChatBeside).not.toHaveBeenCalled();
      });

      it('with the chat beside, stage and chat render together (the chat as a wide-screen column)', async () => {
        stubViewport(true);
        inCallHere();
        groupCallHolder.state.chatBeside = true;
        render(GroupChat, { props: { pointer: callPointer } });
        const stage = await screen.findByTestId('group-call-stage-stub');
        expect(stage.getAttribute('data-chat-open')).toBe('true');
        const body = screen.getByTestId('group-chat-body');
        expect(body.className).toContain('md:flex');
        expect(body.className).toContain('md:w-96');
      });

      it('the close control inside the chat panel collapses the column beside the stage', async () => {
        stubViewport(true);
        inCallHere();
        groupCallHolder.state.chatBeside = true;
        render(GroupChat, { props: { pointer: callPointer } });
        await fireEvent.click(
          await screen.findByTestId('call-chat-panel-stub-close', {}, { timeout: 3000 })
        );
        expect(callViewMocks.toggleChatBeside).toHaveBeenCalledTimes(1);
        expect(callViewMocks.showCallStage).not.toHaveBeenCalled();
      });

      it('on a narrow screen the same control steps back to the stage', async () => {
        stubViewport(false);
        inCallHere();
        groupCallHolder.state.stageHidden = true;
        render(GroupChat, { props: { pointer: callPointer } });
        await fireEvent.click(
          await screen.findByTestId('call-chat-panel-stub-close', {}, { timeout: 3000 })
        );
        expect(callViewMocks.showCallStage).toHaveBeenCalledTimes(1);
        expect(callViewMocks.toggleChatBeside).not.toHaveBeenCalled();
      });

      it('without it, the stage alone fills the channel', async () => {
        stubViewport(true);
        inCallHere();
        render(GroupChat, { props: { pointer: callPointer } });
        const stage = await screen.findByTestId('group-call-stage-stub');
        expect(stage.getAttribute('data-chat-open')).toBe('false');
        expect(screen.getByTestId('group-chat-body').className).not.toContain('md:flex');
      });
    });

    describe('pop-out window', () => {
      it('is offered where the browser can open one, with the title and resolver', async () => {
        popoutHolder.supported = true;
        inCallHere();
        render(GroupChat, { props: { pointer: callPointer } });
        await fireEvent.click(await screen.findByTestId('group-call-stage-stub-popout'));
        expect(popoutHolder.popOutCall).toHaveBeenCalledWith(
          expect.objectContaining({ title: 'Call Chat', identityToPubkey: expect.any(Function) })
        );
      });

      it('is not offered elsewhere', async () => {
        inCallHere();
        render(GroupChat, { props: { pointer: callPointer } });
        await screen.findByTestId('group-call-stage-stub');
        expect(screen.queryByTestId('group-call-stage-stub-popout')).toBeNull();
      });

      it('while popped out the chat fills the channel and a bar brings the call back', async () => {
        inCallHere();
        popoutHolder.open = true;
        render(GroupChat, { props: { pointer: callPointer } });
        const bar = await screen.findByTestId('group-call-popped-out');
        expect(screen.queryByTestId('group-call-stage-stub')).toBeNull();
        expect(screen.getByTestId('group-chat-body').className).toContain('contents');
        await fireEvent.click(within(bar).getByRole('button'));
        expect(popoutHolder.popInCall).toHaveBeenCalledTimes(1);
      });
    });

    it('does not render the stage for a call that belongs to another channel', async () => {
      groupCallHolder.state = {
        stageHidden: false,
        activeKey: `elsewhere@${GROUP_RELAY}`,
        phase: 'ready',
        error: null,
        serverUrl: 'wss://livekit.example',
        token: 'jwt-2'
      };
      render(GroupChat, { props: { pointer: callPointer } });
      await screen.findByTestId('group-call-join');
      expect(screen.queryByTestId('group-call-stage-stub')).toBeNull();
    });

    it('only the stage’s own leave button leaves the call while in one here', async () => {
      inCallHere();
      render(GroupChat, { props: { pointer: callPointer } });
      await screen.findByTestId('group-call-stage-stub');
      expect(screen.queryByTestId('group-call-join')).toBeNull();
      expect(leaveGroupCallMock).not.toHaveBeenCalled();
      expect(joinGroupCallMock).not.toHaveBeenCalled();
    });

    // QA B4/C2: the dock showed ON the call page while it was connecting or
    // had failed — only a mounted stage counted as "on screen".
    it.each([
      ['requesting', 'group-call-pending'],
      ['error', 'group-call-error'],
      ['ended', 'group-call-ended']
    ])('the %s view counts as the call on screen (the dock steps aside)', async (phase, id) => {
      inCallHere();
      groupCallHolder.state.phase = /** @type {any} */ (phase);
      groupCallHolder.state.connected = false;
      if (phase === 'error') groupCallHolder.state.error = new Error('x');
      if (phase === 'ended') groupCallHolder.state.endReason = 'dropped';
      const { unmount } = render(GroupChat, { props: { pointer: callPointer } });
      await screen.findByTestId(id);
      expect(callViewMocks.registerCallStageView).toHaveBeenCalled();
      unmount();
      expect(callViewMocks.unregister).toHaveBeenCalled();
    });

    // A bunker held back by energy saver mode left "Requesting access…"
    // with no way out (laoc, 2026-10-03).
    it('lets the user cancel a call that is still requesting access', async () => {
      inCallHere();
      groupCallHolder.state.phase = 'requesting';
      groupCallHolder.state.connected = false;
      render(GroupChat, { props: { pointer: callPointer } });
      await fireEvent.click(await screen.findByTestId('group-call-pending-cancel'));
      expect(leaveGroupCallMock).toHaveBeenCalled();
    });

    it('offers guest links only once the call is connected, not while connecting (QA B1)', async () => {
      probeCallPassSupport.mockResolvedValue(true);
      try {
        inCallHere();
        groupCallHolder.state.connected = false;
        render(GroupChat, { props: { pointer: callPointer } });
        await screen.findByTestId('group-call-stage-stub');
        await new Promise((r) => setTimeout(r, 20));
        expect(screen.queryByTestId('group-call-stage-stub-invite')).toBeNull();
      } finally {
        probeCallPassSupport.mockResolvedValue(false);
      }
    });

    // The server ended the seat (pass revoked / kicked / room deleted, or
    // the connection died): a readable end state, not "Connecting…".
    describe('call ended by the server', () => {
      /** @param {'removed' | 'dropped'} reason */
      const endedHere = (reason) => {
        inCallHere();
        groupCallHolder.state.phase = 'ended';
        groupCallHolder.state.endReason = reason;
      };

      // Final review 2 minor: a removed user gets no "Rejoin" (the relay
      // blocks their pass) — same rule as CallLanding's !removedHere.
      it('says the user was removed and offers only close', async () => {
        endedHere('removed');
        render(GroupChat, { props: { pointer: callPointer } });
        const ended = await screen.findByTestId('group-call-ended');
        expect(ended.textContent).toContain('You were removed from the call.');
        expect(screen.queryByTestId('group-call-stage-stub')).toBeNull();
        expect(screen.queryByTestId('group-call-pending')).toBeNull();
        expect(screen.queryByTestId('group-call-rejoin')).toBeNull();
        await fireEvent.click(screen.getByTestId('group-call-ended-close'));
        expect(leaveGroupCallMock).toHaveBeenCalledTimes(1);
      });

      it('a connection lost inside a breakout room of this call offers the room and the main room', async () => {
        endedHere('dropped');
        breakoutHolder.state.session = { main: { id: 'callchat', relay: GROUP_RELAY } };
        breakoutHolder.state.currentRoom = { id: 'r1', relay: GROUP_RELAY, name: 'Breakout 1' };
        try {
          render(GroupChat, { props: { pointer: callPointer } });
          await screen.findByTestId('group-call-ended');
          expect(screen.queryByTestId('group-call-rejoin')).toBeNull();
          await fireEvent.click(screen.getByTestId('group-call-rejoin-room'));
          expect(breakoutHolder.rejoinRoom).toHaveBeenCalledTimes(1);
          await fireEvent.click(screen.getByTestId('group-call-to-main'));
          expect(breakoutHolder.returnToMain).toHaveBeenCalledTimes(1);
          expect(joinGroupCallMock).not.toHaveBeenCalled();
        } finally {
          breakoutHolder.state.session = null;
          breakoutHolder.state.currentRoom = null;
        }
      });

      it('says the connection was lost for a dropped call and offers rejoin', async () => {
        endedHere('dropped');
        render(GroupChat, { props: { pointer: callPointer } });
        expect((await screen.findByTestId('group-call-ended')).textContent).toContain(
          'The connection to the call was lost.'
        );
        await fireEvent.click(screen.getByTestId('group-call-rejoin'));
        expect(joinGroupCallMock).toHaveBeenCalledWith(
          expect.objectContaining({ id: 'callchat', relay: GROUP_RELAY }),
          expect.anything(),
          expect.anything()
        );
      });
    });

    // After a reload the call is gone from memory; the note in sessionStorage
    // (groups/call-resume.js) brings a one-click way back while the relay
    // still lists someone in the call.
    describe('after a reload', () => {
      const note = (over = {}) =>
        JSON.stringify({
          pointer: { id: 'callchat', relay: GROUP_RELAY },
          title: 'Standup',
          href: null,
          code: null,
          at: Date.now(),
          ...over
        });

      it('offers "Back into the call" for this channel while someone is still in it, and joins on click', async () => {
        sessionStorage.setItem('edufeed:call-resume', note());
        groupCallHolder.participants = ['f'.repeat(64)];
        try {
          render(GroupChat, { props: { pointer: callPointer } });
          const card = await screen.findByTestId('group-call-resume');
          expect(card.textContent).toContain('You were in this call.');
          await fireEvent.click(screen.getByTestId('group-call-resume-join'));
          expect(joinGroupCallMock).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'callchat', relay: GROUP_RELAY }),
            expect.anything(),
            expect.anything()
          );
        } finally {
          sessionStorage.removeItem('edufeed:call-resume');
          groupCallHolder.participants = [];
        }
      });

      it('offers nothing for another channel, an empty call, or a stale note', async () => {
        groupCallHolder.participants = ['f'.repeat(64)];
        try {
          sessionStorage.setItem(
            'edufeed:call-resume',
            note({ pointer: { id: 'other', relay: GROUP_RELAY } })
          );
          const first = render(GroupChat, { props: { pointer: callPointer } });
          await screen.findByTestId('group-name');
          expect(screen.queryByTestId('group-call-resume')).toBeNull();
          first.unmount();
          sessionStorage.setItem('edufeed:call-resume', note({ at: Date.now() - 11 * 60_000 }));
          const second = render(GroupChat, { props: { pointer: callPointer } });
          await screen.findByTestId('group-name');
          expect(screen.queryByTestId('group-call-resume')).toBeNull();
          second.unmount();
          sessionStorage.setItem('edufeed:call-resume', note());
          groupCallHolder.participants = [];
          render(GroupChat, { props: { pointer: callPointer } });
          await screen.findByTestId('group-name');
          expect(screen.queryByTestId('group-call-resume')).toBeNull();
        } finally {
          sessionStorage.removeItem('edufeed:call-resume');
          groupCallHolder.participants = [];
        }
      });
    });

    it('shows the pending state while the token is requested', async () => {
      groupCallHolder.state = {
        stageHidden: false,
        activeKey: `callchat@${GROUP_RELAY}`,
        phase: 'requesting',
        error: null,
        serverUrl: null,
        token: null
      };
      render(GroupChat, { props: { pointer: callPointer } });
      expect(await screen.findByText('Requesting access…')).toBeTruthy();
      expect(screen.queryByTestId('group-call-stage-stub')).toBeNull();
    });

    // The /c layout renders its page 2-3× (responsive variants hidden by
    // CSS). Every copy of GroupChat sees the same "in a call here" state, so
    // only the VISIBLE copy may mount the stage — a hidden twin connecting
    // too got the first session kicked as a duplicate identity ("could not
    // establish pc connection", live 2026-09-28) and would play remote audio
    // a second time.
    it('mounts the call stage only while this copy of the chat is visible', async () => {
      /** @type {Array<{cb: (entries: any[]) => void, el?: Element}>} */
      const observers = [];
      class FakeIntersectionObserver {
        /** @param {(entries: any[]) => void} cb */
        constructor(cb) {
          this.cb = cb;
          observers.push(this);
        }
        /** @param {Element} el */
        observe(el) {
          this.el = el;
        }
        unobserve() {}
        disconnect() {}
      }
      vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
      try {
        inCallHere();
        render(GroupChat, { props: { pointer: callPointer } });
        await screen.findByTestId('group-call-loading');
        // Not reported visible yet (hidden twin): no stage, no connection.
        expect(screen.queryByTestId('group-call-stage-stub')).toBeNull();

        for (const o of observers) o.cb([{ isIntersecting: true, target: o.el }]);
        expect(await screen.findByTestId('group-call-stage-stub')).toBeTruthy();

        for (const o of observers) o.cb([{ isIntersecting: false, target: o.el }]);
        await waitFor(() => expect(screen.queryByTestId('group-call-stage-stub')).toBeNull());
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('an admin of a non-AV channel gets a one-click Start call when the relay can host calls', async () => {
      avProbe.supported = true;
      const adminPointer = { relay: GROUP_RELAY, id: 'adminchat' };
      render(GroupChat, { props: { pointer: adminPointer } });
      const start = await screen.findByTestId('group-call-start');
      expect(screen.queryByTestId('group-call-join')).toBeNull();
      await fireEvent.click(start);
      await waitFor(() => expect(joinGroupCallMock).toHaveBeenCalled());
      expect(enableGroupCallsMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'adminchat', relay: GROUP_RELAY }),
        expect.objectContaining({ pubkey: ME })
      );
      expect(joinGroupCallMock).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'adminchat' }),
        expect.objectContaining({ pubkey: ME }),
        expect.anything()
      );
    });

    it('no Start call when the relay cannot host calls', async () => {
      avProbe.supported = false;
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'adminchat' } } });
      await screen.findByTestId('group-name');
      await new Promise((r) => setTimeout(r, 0));
      expect(screen.queryByTestId('group-call-start')).toBeNull();
    });

    it('no Start call for a member who is not an admin', async () => {
      avProbe.supported = true;
      render(GroupChat, { props: { pointer } });
      await screen.findByTestId('group-name');
      await new Promise((r) => setTimeout(r, 0));
      expect(screen.queryByTestId('group-call-start')).toBeNull();
    });

    it('a refused Start call is explained and does not join', async () => {
      avProbe.supported = true;
      enableGroupCallsMock.mockRejectedValueOnce(new Error('blocked: not allowed'));
      const { showToast } = await import('$lib/helpers/toast');
      render(GroupChat, { props: { pointer: { relay: GROUP_RELAY, id: 'adminchat' } } });
      await fireEvent.click(await screen.findByTestId('group-call-start'));
      await waitFor(() =>
        expect(showToast).toHaveBeenCalledWith('Calls could not be turned on', 'error')
      );
      expect(joinGroupCallMock).not.toHaveBeenCalled();
    });

    it('offers a retry when the token request failed', async () => {
      groupCallHolder.state = {
        stageHidden: false,
        activeKey: `callchat@${GROUP_RELAY}`,
        phase: 'error',
        error: new Error('nope'),
        serverUrl: null,
        token: null
      };
      render(GroupChat, { props: { pointer: callPointer } });
      expect(await screen.findByText('call failed')).toBeTruthy();
      await fireEvent.click(screen.getByText('Try again'));
      expect(joinGroupCallMock).toHaveBeenCalledTimes(1);
    });
  });
});
