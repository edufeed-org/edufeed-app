/** @vitest-environment jsdom */
// hostSection$ must tell "still loading" from "nothing here": silent until
// the relay answered or the store has something from this relay.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Subject } from 'rxjs';
import { EventStore } from 'applesauce-core';
import { addSeenRelay } from 'applesauce-core/helpers';

const h = vi.hoisted(() => ({
  store: /** @type {any} */ (null),
  request: /** @type {any} */ (null),
  filters: /** @type {any[]} */ ([])
}));

vi.mock('$lib/stores/nostr-infrastructure.svelte.js', () => ({
  get eventStore() {
    return h.store;
  }
}));
vi.mock('$lib/loaders/base.js', () => ({
  fetchEvents: (/** @type {string[]} */ _relays, /** @type {any} */ filter) => {
    h.filters.push(filter);
    return h.request;
  }
}));

const { hostSection$, loadOlderHostEvents } = await import('$lib/groups/host-content.svelte.js');

const HOST = 'wss://host.example';
let n = 0;
const thread = (relay = 'wss://host.example/') => {
  const event = {
    id: String(++n).padStart(64, '0'),
    kind: 11,
    pubkey: 'a'.repeat(64),
    created_at: 100 + n,
    tags: [],
    content: '',
    sig: ''
  };
  addSeenRelay(event, relay);
  return event;
};

describe('hostSection$', () => {
  /** @type {any[][]} */
  let seen;
  beforeEach(() => {
    h.store = new EventStore();
    h.store.verifyEvent = () => true;
    h.request = new Subject();
    h.filters.length = 0;
    seen = [];
    localStorage.clear();
  });

  it('says nothing while the relay has not answered, then an empty list', () => {
    const sub = hostSection$(HOST, 'threads').subscribe((list) => seen.push(list));
    expect(seen).toEqual([]);
    h.request.complete();
    expect(seen).toEqual([[]]);
    sub.unsubscribe();
  });

  it('lists what the store holds from this relay before the request ends', () => {
    const sub = hostSection$(HOST, 'threads').subscribe((list) => seen.push(list));
    const mine = thread();
    h.store.add(mine);
    h.store.add(thread('wss://other.example/'));
    expect(seen.at(-1)).toEqual([mine]);
    sub.unsubscribe();
  });

  it('forgets a remembered section whose page came back empty', () => {
    localStorage.setItem(`hostSections:${HOST}`, JSON.stringify(['threads', 'articles']));
    const sub = hostSection$(HOST, 'threads').subscribe();
    h.request.complete();
    expect(JSON.parse(localStorage.getItem(`hostSections:${HOST}`) ?? '')).toEqual(['articles']);
    sub.unsubscribe();
  });
});

describe('loadOlderHostEvents', () => {
  it('asks for one page from before the given time and returns what came', async () => {
    h.request = new Subject();
    h.filters.length = 0;
    const answer = loadOlderHostEvents(HOST, 'articles', 500);
    const sent = thread();
    h.request.next(sent);
    h.request.complete();
    expect(await answer).toEqual([sent]);
    expect(h.filters).toEqual([{ kinds: [30023], limit: 50, until: 499 }]);
  });
});
