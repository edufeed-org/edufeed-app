/**
 * Contacts Store — Bulk Mailbox Loading Tests
 *
 * Tests that loading contacts also loads the relay lists (kind 10002, for
 * the outbox model) and profiles of all followed pubkeys, through
 * refreshFollows (its own behaviour: follows-refresh.test.js).
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const USER_PUBKEY = 'user123';
const CONTACT_A = 'contact_a_pubkey';
const CONTACT_B = 'contact_b_pubkey';
const CONTACT_C = 'contact_c_pubkey';

// --- Capture what refreshFollows receives ---

/** @type {Array<{args: any[], subscribeFn: ReturnType<typeof vi.fn>}>} */
const refreshCalls = [];

/** @param {any[]} args */
function mockRefreshFollows(...args) {
  const subscribeFn = vi.fn(() => ({ unsubscribe: vi.fn() }));
  refreshCalls.push({ args, subscribeFn });
  return { subscribe: subscribeFn };
}

/** @type {{ next?: Function } | null} */
let capturedModelHandler = null;

// --- Mocks ---

vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  eventStore: {
    model: vi.fn(() => ({
      subscribe: vi.fn((/** @type {any} */ handler) => {
        capturedModelHandler = handler;
        return { unsubscribe: vi.fn() };
      })
    })),
    getReplaceable: vi.fn(() => undefined)
  },
  pool: {}
}));

vi.mock('applesauce-core/models', () => ({
  ContactsModel: class ContactsModel {}
}));

vi.mock('applesauce-core/helpers', () => ({
  getProfileContent: vi.fn(() => undefined)
}));

vi.mock('$lib/loaders/contact-list-loader.js', () => ({
  createContactListLoader: vi.fn(() => ({
    subscribe: vi.fn(() => ({ unsubscribe: vi.fn() }))
  }))
}));

vi.mock('$lib/loaders/follows-refresh.js', () => ({
  refreshFollows: (/** @type {any[]} */ ...args) => mockRefreshFollows(...args)
}));

vi.mock('$lib/services/relay-service.svelte.js', () => ({
  getWriteRelays: vi.fn(async () => ['wss://relay.example.com']),
  getRelayListLookupRelays: vi.fn(() => ['wss://purplepag.es', 'wss://relay.nos.social'])
}));

vi.mock('$lib/helpers/relay-helper.js', () => ({
  getProfileLookupRelays: vi.fn(() => ['wss://relay.example.com']),
  getEventLoaderLookupRelays: () => []
}));

describe('contacts store — bulk mailbox loading', () => {
  /** @type {typeof import('$lib/stores/contacts.svelte.js').contactsStore} */
  let contactsStore;

  beforeEach(async () => {
    vi.clearAllMocks();
    capturedModelHandler = null;
    refreshCalls.length = 0;

    vi.resetModules();
    const mod = await import('../stores/contacts.svelte.js');
    contactsStore = mod.contactsStore;
  });

  it('loads relay lists and profiles for all contacts after kind 3 loads', async () => {
    await contactsStore.loadContacts(USER_PUBKEY);

    // Simulate ContactsModel emitting followed pubkeys
    capturedModelHandler?.next?.([
      { pubkey: CONTACT_A },
      { pubkey: CONTACT_B },
      { pubkey: CONTACT_C }
    ]);

    expect(refreshCalls).toHaveLength(1);
    expect(refreshCalls[0].args).toEqual([
      USER_PUBKEY,
      [CONTACT_A, CONTACT_B, CONTACT_C],
      {
        relayListRelays: ['wss://purplepag.es', 'wss://relay.nos.social'],
        profileRelays: ['wss://relay.example.com']
      }
    ]);
    expect(refreshCalls[0].subscribeFn).toHaveBeenCalled();
  });

  // The ContactsModel re-emits when the list changes (and on every republish).
  it('asks for each contact once per load: a re-emission brings only the new follow', async () => {
    await contactsStore.loadContacts(USER_PUBKEY);
    capturedModelHandler?.next?.([{ pubkey: CONTACT_A }]);
    capturedModelHandler?.next?.([{ pubkey: CONTACT_A }, { pubkey: CONTACT_B }]);

    expect(refreshCalls.map((call) => call.args[1])).toEqual([[CONTACT_A], [CONTACT_B]]);
  });

  it('asks again after the store was cleared (another account)', async () => {
    await contactsStore.loadContacts(USER_PUBKEY);
    capturedModelHandler?.next?.([{ pubkey: CONTACT_A }]);
    contactsStore.clear();
    await contactsStore.loadContacts(USER_PUBKEY);
    capturedModelHandler?.next?.([{ pubkey: CONTACT_A }]);

    expect(refreshCalls.map((call) => call.args[1])).toEqual([[CONTACT_A], [CONTACT_A]]);
  });

  // Note: cleanup of mailbox subscriptions on clear() is verified by
  // contacts-store.test.js which tests the clear() method comprehensively.
  // The mailbox subscription is pushed to the same activeSubscriptions array.
});
