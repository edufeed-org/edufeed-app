/**
 * A stranger the user has written to is no longer a stranger: the
 * conversation leaves the requests folder. The DM service reads the user's
 * own rumors from the shared, throttled DmRumorsModel (a second full model
 * over every gift wrap re-ran on each of thousands of unlock updates,
 * 2026-12-29), and a file message counts as an answer like a text message.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { of, BehaviorSubject } from 'rxjs';

const streams = vi.hoisted(() => ({
  conversations: /** @type {any} */ (null),
  rumors: /** @type {any} */ (null)
}));
vi.mock('$lib/models/wrapped-dm.js', () => ({
  DmConversationsModel: 'DmConversationsModel',
  DmRumorsModel: 'DmRumorsModel'
}));
vi.mock('$lib/services/live-subscription.js', () => import('../__mocks__/live-subscription.js'));
vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  eventStore: {
    getReplaceable: vi.fn(() => undefined),
    add: vi.fn(),
    model: vi.fn((model) =>
      model === 'DmConversationsModel'
        ? streams.conversations
        : model === 'DmRumorsModel'
          ? streams.rumors
          : of([])
    ),
    // an empty contact list: every sender is a stranger, and follows are settled
    replaceable: vi.fn((kind) => of(kind === 3 ? { tags: [] } : undefined)),
    timeline: vi.fn(() => of([]))
  },
  pool: {
    request: vi.fn(() => of()),
    group: vi.fn(() => ({ subscription: vi.fn(() => of()) })),
    relay: vi.fn(() => ({ challenge$: of(null), authenticated: false }))
  }
}));
vi.mock('$lib/loaders/base.js', () => ({ addressLoader: vi.fn(() => of()) }));
vi.mock('$lib/services/relay-service.svelte.js', () => ({
  getRelayListLookupRelays: () => [],
  getWriteRelays: async () => [],
  getReadRelays: async () => []
}));
vi.mock('$lib/stores/config.svelte.js', () => ({ runtimeConfig: { fallbackRelays: [] } }));
vi.mock('applesauce-common/helpers/encrypted-content-cache', () => ({
  persistEncryptedContent: () => () => {}
}));
vi.mock('applesauce-common/models', () => ({ GiftWrapsModel: 'GiftWrapsModel' }));

const { initializeDMs, cleanup, getKnownDmConversations, getDmRequestConversations } = await import(
  '$lib/services/dm-service.svelte.js'
);

const ME = 'a'.repeat(64);
const STRANGER = 'b'.repeat(64);
const SIGNER = /** @type {any} */ ({ getPublicKey: async () => ME });
const CONV_ID = [ME, STRANGER].sort().join(':');

/** @param {string} author @param {number} kind @param {number} at */
function rumor(author, kind, at) {
  return {
    id: `r-${at}`,
    kind,
    pubkey: author,
    created_at: at,
    tags: [['p', author === ME ? STRANGER : ME]],
    content: kind === 15 ? 'https://x/a.bin' : 'hallo'
  };
}

beforeEach(() => {
  localStorage.clear();
  streams.conversations = new BehaviorSubject([
    { id: CONV_ID, participants: [ME, STRANGER], lastMessage: rumor(STRANGER, 14, 2000) }
  ]);
  streams.rumors = new BehaviorSubject([]);
});
afterEach(() => cleanup());

describe('conversations the user has answered', () => {
  it('a stranger who wrote first lands in the requests', () => {
    initializeDMs(ME, SIGNER);
    expect(getDmRequestConversations().map((c) => c.id)).toEqual([CONV_ID]);
    expect(getKnownDmConversations()).toEqual([]);
  });

  it('a file the user sent to the stranger moves the conversation out of the requests', () => {
    initializeDMs(ME, SIGNER);
    streams.rumors.next([rumor(STRANGER, 14, 2000), rumor(ME, 15, 1000)]);
    expect(getKnownDmConversations().map((c) => c.id)).toEqual([CONV_ID]);
    expect(getDmRequestConversations()).toEqual([]);
  });

  it("a private reaction is not an answer, and the stranger's own rumors never count", () => {
    initializeDMs(ME, SIGNER);
    streams.rumors.next([rumor(STRANGER, 14, 2000), rumor(ME, 7, 1500)]);
    expect(getDmRequestConversations().map((c) => c.id)).toEqual([CONV_ID]);
  });
});
