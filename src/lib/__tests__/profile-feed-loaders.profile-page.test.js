/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchEvents = vi.fn(() => ({ subscribe: () => ({ unsubscribe() {} }) }));
vi.mock('$lib/loaders/base.js', () => ({ fetchEvents, fetchOutbox: fetchEvents }));
vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({ eventStore: {} }));
const runtimeConfig = vi.hoisted(() => /** @type {{ fallbackRelays?: string[] }} */ ({}));
vi.mock('$lib/stores/config.svelte.js', () => ({ runtimeConfig }));
const getWriteRelays = vi.fn(async () => ['wss://own/']);
vi.mock('$lib/services/relay-service.svelte.js', () => ({ getWriteRelays }));
vi.mock('$lib/helpers/relay-helper.js', () => ({
  getProfileLookupRelays: () => ['wss://lookup/'],
  getNoteRelays: () => ['wss://notes/'],
  getCalendarRelays: () => ['wss://cal/'],
  getEducationalRelays: () => ['wss://edu/'],
  getArticleRelays: () => ['wss://long/'],
  getAllLookupRelays: () => ['wss://all/'],
  getCommunikeyRelays: () => ['wss://ck/']
}));

const { startProfileFeedLoaders } = await import('$lib/loaders/profile-feed-loaders.js');

/** @returns {Array<[string[], any]>} */
const calls = () => /** @type {any} */ (fetchEvents.mock.calls);
const asksForPublications = () =>
  calls().some(([relays, f]) => relays.includes('wss://edu/') && f.kinds?.includes(30040));

describe('startProfileFeedLoaders: profile page', () => {
  beforeEach(() => {
    fetchEvents.mockClear();
    getWriteRelays.mockClear();
    delete runtimeConfig.fallbackRelays;
  });

  it('fetches kind 30040 from the educational relays for the profile page', () => {
    startProfileFeedLoaders({ pubkeys: ['a'.repeat(64)], profilePage: true });
    expect(asksForPublications()).toBe(true);
  });

  // Wikis (NIP-54) live wherever the author publishes them — the same
  // all-lookup set the /wiki/<topic> route reads.
  it('fetches kind 30818 from the lookup relays for the profile page', () => {
    startProfileFeedLoaders({ pubkeys: ['a'.repeat(64)], profilePage: true });
    expect(
      calls().some(([relays, f]) => relays.includes('wss://all/') && f.kinds?.includes(30818))
    ).toBe(true);
  });

  // The lookup set contains indexers: they hold no notes, answer EOSE at
  // once and so end the one-shot before the note relays have answered.
  it('fetches notes and reposts from the note relays, not the profile lookup set', () => {
    startProfileFeedLoaders({ pubkeys: ['a'.repeat(64)], profilePage: true });
    for (const kind of [1, 6]) {
      expect(
        calls().some(([relays, f]) => relays.includes('wss://notes/') && f.kinds?.includes(kind))
      ).toBe(true);
    }
    expect(calls().some(([relays]) => relays.includes('wss://lookup/'))).toBe(false);
  });

  // Gated mode: the note relays are the app relays only. The newest notes of
  // a profile were then missing unless a write relay's AUTH got answered.
  it('also asks the fallback relays the note relays leave out for notes and reposts', () => {
    runtimeConfig.fallbackRelays = ['wss://notes/', 'wss://public/'];
    startProfileFeedLoaders({ pubkeys: ['a'.repeat(64)], profilePage: true });
    const call = calls().find(([relays]) => relays.includes('wss://public/'));
    expect(call?.[0]).toEqual(['wss://public/']);
    expect(call?.[1].map((/** @type {any} */ f) => f.kinds)).toEqual([[1], [6, 16]]);
    expect(call?.[1][0].authors).toEqual(['a'.repeat(64)]);
  });

  it('asks no fallback relay twice, and none for the dashboard feeds', () => {
    runtimeConfig.fallbackRelays = ['wss://notes/'];
    startProfileFeedLoaders({ pubkeys: ['a'.repeat(64)], profilePage: true });
    // The fallback request is the only synchronous one with a filter list.
    expect(calls().some(([, f]) => Array.isArray(f))).toBe(false);
    fetchEvents.mockClear();
    runtimeConfig.fallbackRelays = ['wss://public/'];
    startProfileFeedLoaders({ pubkeys: ['a'.repeat(64)] });
    expect(calls().some(([relays]) => relays.includes('wss://public/'))).toBe(false);
  });

  it('leaves the feeds (dashboard) without wikis', () => {
    startProfileFeedLoaders({ pubkeys: ['a'.repeat(64)] });
    expect(calls().some(([, f]) => f.kinds?.includes(30818))).toBe(false);
  });

  it('leaves the feeds (dashboard) without publications', () => {
    startProfileFeedLoaders({ pubkeys: ['a'.repeat(64)] });
    expect(calls().some(([, f]) => f.kinds?.includes(30040))).toBe(false);
  });

  // Own content often lives only on the author's NIP-65 write relays (the
  // same leg "Meine Inhalte" has) — a cold profile otherwise misses it.
  it("also asks the author's write relays for every profile kind", async () => {
    startProfileFeedLoaders({ pubkeys: ['a'.repeat(64)], profilePage: true });
    await vi.waitFor(() => expect(getWriteRelays).toHaveBeenCalledWith('a'.repeat(64)));
    await vi.waitFor(() =>
      expect(calls().some(([relays]) => relays.includes('wss://own/'))).toBe(true)
    );
    const [, filters] = /** @type {[string[], any]} */ (
      calls().find(([relays]) => relays.includes('wss://own/'))
    );
    const list = Array.isArray(filters) ? filters : [filters];
    for (const f of list) expect(f.authors).toEqual(['a'.repeat(64)]);
    const kinds = list.flatMap((f) => f.kinds);
    expect(kinds).toEqual(expect.arrayContaining([1, 30023, 30040, 30818, 39701, 1068, 6, 16]));
    // One limit per content group: an author's many notes must not push
    // older publications or articles out of a shared limit.
    const notes = list.find((f) => f.kinds.includes(1));
    expect(notes.kinds).not.toContain(30040);
    expect(notes.kinds).not.toContain(30023);
  });

  it('does not query write relays after the caller unsubscribed', async () => {
    const subs = startProfileFeedLoaders({ pubkeys: ['a'.repeat(64)], profilePage: true });
    for (const sub of subs) sub.unsubscribe();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls().some(([relays]) => relays.includes('wss://own/'))).toBe(false);
  });

  it('leaves the dashboard feeds on their own relay sources', () => {
    startProfileFeedLoaders({ pubkeys: ['a'.repeat(64)] });
    expect(getWriteRelays).not.toHaveBeenCalled();
  });
});
