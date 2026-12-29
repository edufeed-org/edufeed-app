// @ts-nocheck
/** @vitest-environment node */
/**
 * Local replacements for applesauce's WrappedMessages* models, which keep
 * kind 14 only. A conversation whose newest event is a file must still appear
 * in the list, and a private reaction must reach the thread without becoming
 * a message bubble.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { firstValueFrom, of, Subject } from 'rxjs';

const rumors = new Map();
vi.mock('applesauce-common/helpers/gift-wrap', () => ({
  getGiftWrapRumor: (wrap) => rumors.get(wrap.id)
}));
vi.mock('applesauce-core/observable', () => ({ watchEventsUpdates: () => (source) => source }));

import { DmRumorsModel, DmConversationsModel, DmThreadModel } from '$lib/models/wrapped-dm.js';

const ME = 'a'.repeat(64);
const PEER = 'b'.repeat(64);

/** @param {string} id @param {number} kind @param {number} at @param {string[][]} [extra] @param {string} [content] */
function wrap(id, kind, at, extra = [], content = '') {
  rumors.set(id, {
    id: `r-${id}`,
    pubkey: ME,
    kind,
    created_at: at,
    tags: [['p', PEER], ...extra],
    content
  });
  return { id, kind: 1059, created_at: at, tags: [['p', ME]], content: '' };
}

/** store stub: timeline() returns the wraps we hand it; model() routes through the same store,
 * matching the applesauce convention (and what real EventStore memoisation relies on). */
const storeWith = (wraps) => {
  const store = {
    timeline: () => of(wraps),
    model: (factory, ...args) => factory(...args)(store)
  };
  return store;
};

describe('DmRumorsModel', () => {
  it('keeps chat, file and reaction rumors and drops everything else, newest first', async () => {
    rumors.clear();
    const store = storeWith([
      wrap('w1', 14, 100),
      wrap('w2', 15, 300, [], 'https://x/a.bin'),
      wrap('w3', 7, 200, [['e', 'r-w1']], '+'),
      wrap('w4', 1, 400)
    ]);
    const out = await firstValueFrom(DmRumorsModel(ME)(store));
    expect(out.map((r) => r.kind)).toEqual([15, 7, 14]);
  });

  it('collapses duplicate rumor ids — they key a {#each} in the thread', async () => {
    rumors.clear();
    // Two distinct wraps carrying the same rumor id: a duplicate key in the
    // reaction {#each} throws each_key_duplicate in production.
    const a = wrap('w1', 7, 300, [['e', 'target']], '🔥');
    const b = wrap('w2', 7, 200, [['e', 'target']], '👍');
    rumors.get('w2').id = rumors.get('w1').id;
    const out = await firstValueFrom(DmRumorsModel(ME)(storeWith([a, b])));
    expect(out).toHaveLength(1);
    // newest-first sort runs before the dedupe, so the newest wins
    expect(out[0].content).toBe('🔥');
  });

  it('drops rumors with a missing or non-string id', async () => {
    rumors.clear();
    const good = wrap('w1', 14, 100);
    const noId = wrap('w2', 14, 200);
    delete rumors.get('w2').id;
    const numeric = wrap('w3', 14, 300);
    rumors.get('w3').id = 42;
    const empty = wrap('w4', 14, 400);
    rumors.get('w4').id = '';
    const out = await firstValueFrom(DmRumorsModel(ME)(storeWith([good, noId, numeric, empty])));
    expect(out.map((r) => r.id)).toEqual(['r-w1']);
  });

  it('skips wraps that are still locked (no rumor yet)', async () => {
    rumors.clear();
    const locked = { id: 'w9', kind: 1059, created_at: 1, tags: [['p', ME]], content: '' };
    const out = await firstValueFrom(DmRumorsModel(ME)(storeWith([locked])));
    expect(out).toEqual([]);
  });
});

describe('DmConversationsModel', () => {
  it('lists a conversation whose only message is a file', async () => {
    rumors.clear();
    const store = storeWith([wrap('w1', 15, 100, [], 'https://x/a.bin')]);
    const [conv] = await firstValueFrom(DmConversationsModel(ME)(store));
    expect(conv.id).toBe([ME, PEER].sort().join(':'));
    expect(conv.participants.sort()).toEqual([ME, PEER].sort());
    expect(conv.lastMessage.kind).toBe(15);
  });

  it('never lets a reaction become the conversation preview', async () => {
    rumors.clear();
    const store = storeWith([wrap('w1', 14, 100), wrap('w2', 7, 999, [['e', 'r-w1']], '+')]);
    const [conv] = await firstValueFrom(DmConversationsModel(ME)(store));
    expect(conv.lastMessage.kind).toBe(14);
  });
});

describe('DmThreadModel', () => {
  it('returns the conversation messages oldest-first with reactions keyed by target', async () => {
    rumors.clear();
    const store = storeWith([
      wrap('w1', 14, 100),
      wrap('w2', 15, 200, [], 'https://x/a.bin'),
      wrap('w3', 7, 300, [['e', 'r-w1']], '🔥')
    ]);
    const out = await firstValueFrom(DmThreadModel(ME, [ME, PEER])(store));
    expect(out.messages.map((m) => m.kind)).toEqual([14, 15]);
    expect(out.reactionsByTarget.get('r-w1')?.map((r) => r.content)).toEqual(['🔥']);
  });

  it('excludes other conversations', async () => {
    rumors.clear();
    const OTHER = 'c'.repeat(64);
    const store = storeWith([wrap('w1', 14, 100)]);
    const out = await firstValueFrom(DmThreadModel(ME, [ME, OTHER])(store));
    expect(out.messages).toEqual([]);
  });
});

// Every add and every unlock re-emits the whole wrap timeline. 1500 wraps
// unlocking with an open thread re-rendered it thousands of times (2026-12-29).
describe('bursts of store emissions', () => {
  afterEach(() => vi.useRealTimers());

  /** store stub whose timeline is pushed by hand */
  const liveStore = () => {
    const timeline$ = new Subject();
    const store = {
      timeline: () => timeline$,
      model: (factory, ...args) => factory(...args)(store)
    };
    return { store, timeline$ };
  };

  it('passes the first emission at once and folds the rest of a burst into one', () => {
    vi.useFakeTimers();
    rumors.clear();
    const { store, timeline$ } = liveStore();
    const seen = [];
    const sub = DmRumorsModel(ME)(store).subscribe((out) => seen.push(out.length));

    const w1 = wrap('w1', 14, 100);
    const w2 = wrap('w2', 14, 200);
    const w3 = wrap('w3', 14, 300);
    timeline$.next([w1]);
    expect(seen).toEqual([1]);

    timeline$.next([w1, w2]);
    timeline$.next([w1, w2, w3]);
    expect(seen).toEqual([1]);

    vi.advanceTimersByTime(100);
    expect(seen).toEqual([1, 3]);
    sub.unsubscribe();
  });

  it('keeps a thread silent while only other conversations change', () => {
    vi.useFakeTimers();
    rumors.clear();
    const OTHER = 'c'.repeat(64);
    const { store, timeline$ } = liveStore();
    const seen = [];
    const sub = DmThreadModel(ME, [ME, PEER])(store).subscribe((out) => seen.push(out));

    const mine = wrap('w1', 14, 100);
    const elsewhere = wrap('w2', 14, 200);
    rumors.get('w2').tags = [['p', OTHER]];
    const reaction = wrap('w3', 7, 300, [['e', 'r-w1']], '+');

    timeline$.next([mine]);
    vi.advanceTimersByTime(100);
    timeline$.next([mine, elsewhere]);
    vi.advanceTimersByTime(100);
    expect(seen).toHaveLength(1);

    timeline$.next([mine, elsewhere, reaction]);
    vi.advanceTimersByTime(100);
    expect(seen).toHaveLength(2);
    expect(seen[1].reactionsByTarget.get('r-w1')).toHaveLength(1);
    sub.unsubscribe();
  });
});
