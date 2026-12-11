// @ts-nocheck
/** @vitest-environment node */
/**
 * followed-by loader — "Gefolgt von Anna, Jörg +3" on people search cards:
 * which of the viewer's follows have a subject in their kind 3. Contact
 * lists of the follows that tag the subjects are fetched once per subject
 * (chunked authors), the answer is computed from the EventStore.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EMPTY, Subject } from 'rxjs';

const F1 = '1'.repeat(64);
const F2 = '2'.repeat(64);
const F3 = '3'.repeat(64);
const S1 = 'a'.repeat(64);
const S2 = 'b'.repeat(64);

/** @type {Map<string, any>} */
let contactLists = new Map();
const store = vi.hoisted(() => ({ getReplaceable: vi.fn() }));
vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({ eventStore: store }));
const loaders = vi.hoisted(() => ({ fetchEvents: vi.fn() }));
// One relay at a time, after the page's own content: see fetchEventsFromFirst.
vi.mock('$lib/loaders/base.js', () => ({ fetchEventsFromFirst: loaders.fetchEvents }));

/** @type {Map<string, string>} */
const storage = new Map();
vi.stubGlobal('localStorage', {
  getItem: (k) => storage.get(k) ?? null,
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k)
});
vi.mock('$lib/helpers/relay-helper.js', () => ({
  getProfileLookupRelays: () => ['wss://lookup.example']
}));

const mod = await import('$lib/loaders/followed-by.js');

const kind3 = (pubkey, follows) => ({
  kind: 3,
  pubkey,
  created_at: 1,
  tags: follows.map((p) => ['p', p]),
  content: ''
});

beforeEach(() => {
  storage.clear();
  mod._resetFollowedBy();
  contactLists = new Map([
    [F1, kind3(F1, [S1, S2])],
    [F2, kind3(F2, [S2])]
  ]);
  store.getReplaceable.mockImplementation((_kind, pubkey) => contactLists.get(pubkey));
  loaders.fetchEvents.mockReset();
  loaders.fetchEvents.mockReturnValue(EMPTY);
});

describe('followersAmong', () => {
  it('names the follows whose contact list has the subject, in follow order', () => {
    expect(mod.followersAmong(S2, [F2, F1, F3])).toEqual([F2, F1]);
    expect(mod.followersAmong(S1, [F1, F2, F3])).toEqual([F1]);
  });

  it('never counts the subject as following itself', () => {
    contactLists.set(S1, kind3(S1, [S1]));
    expect(mod.followersAmong(S1, [S1, F2])).toEqual([]);
  });
});

describe('requestFollowedBy', () => {
  // The follows' lists are not in the store yet.
  beforeEach(() => {
    contactLists = new Map();
  });

  // Two batches of subjects each brought back the same ~140 KB lists.
  it('does not ask for a follow whose contact list is already in the store', () => {
    contactLists.set(F1, kind3(F1, [S2]));
    mod.requestFollowedBy([S1], [F1, F2]);
    expect(loaders.fetchEvents.mock.calls[0][1].authors).toEqual([F2]);
  });

  it('starts the next request only when the one before has answered', () => {
    const first = new Subject();
    loaders.fetchEvents.mockReturnValueOnce(first);
    mod.requestFollowedBy([S1], [F1, F2]);
    mod.requestFollowedBy([S2], [F1, F2]);
    expect(loaders.fetchEvents).toHaveBeenCalledTimes(1);
    contactLists.set(F1, kind3(F1, [S1, S2])); // the first answer brought F1's list
    first.complete();
    expect(loaders.fetchEvents).toHaveBeenCalledTimes(2);
    expect(loaders.fetchEvents.mock.calls[1][1]).toMatchObject({ authors: [F2], '#p': [S2] });
  });

  it('asks nobody when every follow’s list is in the store', () => {
    contactLists.set(F1, kind3(F1, [S2]));
    mod.requestFollowedBy([S1], [F1]);
    expect(loaders.fetchEvents).not.toHaveBeenCalled();
  });

  it('asks the lookup relays for the follows’ contact lists that tag the subjects', () => {
    mod.requestFollowedBy([S1, S2], [F1, F2]);
    expect(loaders.fetchEvents).toHaveBeenCalledWith(['wss://lookup.example'], {
      kinds: [3],
      authors: [F1, F2],
      '#p': [S1, S2]
    });
  });

  it('asks about a subject only once', () => {
    mod.requestFollowedBy([S1], [F1]);
    mod.requestFollowedBy([S1, S2], [F1]);
    expect(loaders.fetchEvents).toHaveBeenCalledTimes(2);
    expect(loaders.fetchEvents.mock.calls[1][1]['#p']).toEqual([S2]);
  });

  it('asks again when the follow list changes (another account, new follows)', () => {
    mod.requestFollowedBy([S1], [F1]);
    mod.requestFollowedBy([S1], [F1, F2]);
    expect(loaders.fetchEvents).toHaveBeenCalledTimes(2);
  });

  it('chunks a long follow list', () => {
    const follows = Array.from({ length: 450 }, (_, i) => i.toString(16).padStart(64, '0'));
    mod.requestFollowedBy([S1], follows);
    expect(loaders.fetchEvents.mock.calls.map(([, f]) => f.authors.length)).toEqual([200, 200, 50]);
  });

  it('does nothing without follows', () => {
    mod.requestFollowedBy([S1], []);
    expect(loaders.fetchEvents).not.toHaveBeenCalled();
  });

  it('announces arriving contact lists', () => {
    const events = new Subject();
    loaders.fetchEvents.mockReturnValue(events);
    const seen = [];
    const sub = mod.followedByUpdates.subscribe(() => seen.push(1));
    mod.requestFollowedBy([S1], [F1]);
    events.next(kind3(F1, [S1]));
    events.complete();
    sub.unsubscribe();
    expect(seen.length).toBeGreaterThan(0);
  });
});

// The follows' contact lists are ~140 KB each: asking again on every page
// load was 57 MB on the home page (2026-12-11). The answer — which follows
// follow a subject — is a few pubkeys, kept per device.
describe('followed-by cache', () => {
  /** Ask, let the relays answer, then start a fresh page session with an empty store. */
  function answeredThenReloaded() {
    const lists = contactLists;
    contactLists = new Map();
    const events = new Subject();
    loaders.fetchEvents.mockReturnValue(events);
    mod.requestFollowedBy([S1, S2], [F1, F2]);
    contactLists = lists; // the relay's answer lands in the store
    events.complete();
    mod._resetFollowedBy();
    contactLists = new Map();
    loaders.fetchEvents.mockReset();
    loaders.fetchEvents.mockReturnValue(EMPTY);
  }

  it('answers from the device cache after a reload, without asking the relays', () => {
    answeredThenReloaded();
    expect(mod.followersAmong(S2, [F1, F2])).toEqual([F1, F2]);
    expect(mod.followersAmong(S1, [F1, F2])).toEqual([F1]);
    mod.requestFollowedBy([S1, S2], [F1, F2]);
    expect(loaders.fetchEvents).not.toHaveBeenCalled();
  });

  it('remembers "nobody" too', () => {
    const S3 = 'c'.repeat(64);
    contactLists = new Map();
    loaders.fetchEvents.mockReturnValue(EMPTY);
    mod.requestFollowedBy([S3], [F1, F2]);
    mod._resetFollowedBy();
    loaders.fetchEvents.mockClear();
    mod.requestFollowedBy([S3], [F1, F2]);
    expect(loaders.fetchEvents).not.toHaveBeenCalled();
  });

  it('serves a stale answer and asks again in the background', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      answeredThenReloaded();
      vi.setSystemTime(Date.now() + mod.FOLLOWED_BY_TTL_MS + 1);
      expect(mod.followersAmong(S1, [F1, F2])).toEqual([F1]);
      mod.requestFollowedBy([S1], [F1, F2]);
      expect(loaders.fetchEvents).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores the cache of another follow list', () => {
    answeredThenReloaded();
    expect(mod.followersAmong(S1, [F1, F2, F3])).toEqual([]);
    mod.requestFollowedBy([S1], [F1, F2, F3]);
    expect(loaders.fetchEvents).toHaveBeenCalledTimes(1);
  });

  it('a request that was cut off (unsubscribed page, no answer) is not remembered', () => {
    contactLists = new Map();
    loaders.fetchEvents.mockReturnValue(new Subject());
    mod.requestFollowedBy([S1], [F1, F2]);
    mod._resetFollowedBy();
    loaders.fetchEvents.mockClear();
    mod.requestFollowedBy([S1], [F1, F2]);
    expect(loaders.fetchEvents).toHaveBeenCalledTimes(1);
  });
});
