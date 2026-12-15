/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { prepareHostEvents, sectionsWithContent, hostSectionOf } from '$lib/groups/host-content.js';

const ok = () => true;
const ev = (/** @type {any} */ o) => ({
  id: Math.random().toString(36).slice(2),
  pubkey: 'a'.repeat(64),
  created_at: 100,
  tags: [],
  content: '',
  ...o
});

describe('prepareHostEvents', () => {
  it('drops events of a kind the section did not ask for and events that fail verification', () => {
    const thread = ev({ kind: 11 });
    const stray = ev({ kind: 1 });
    const forged = ev({ kind: 11, id: 'forged' });
    const out = prepareHostEvents([thread, stray, forged], 'threads', (e) => e.id !== 'forged');
    expect(out).toEqual([thread]);
  });

  it('keeps one copy per id and the newest version per address, newest first', () => {
    const old = ev({ kind: 30023, created_at: 1, tags: [['d', 'x']] });
    const fresh = ev({ kind: 30023, created_at: 5, tags: [['d', 'x']] });
    const other = ev({ kind: 30023, created_at: 9, tags: [['d', 'y']] });
    expect(prepareHostEvents([old, fresh, fresh, other], 'articles', ok)).toEqual([other, fresh]);
  });

  it('leaves channel meetings to their channel', () => {
    const open = ev({ kind: 31923, tags: [['d', 'a']] });
    const meeting = ev({
      kind: 31923,
      tags: [
        ['d', 'b'],
        ['h', 'room1']
      ]
    });
    expect(prepareHostEvents([open, meeting], 'calendar', ok)).toEqual([open]);
  });
});

describe('sectionsWithContent', () => {
  it('names the sections a probe found something for, in display order', () => {
    const events = [ev({ kind: 31923, tags: [['d', 'a']] }), ev({ kind: 11 })];
    expect(sectionsWithContent(events, ok)).toEqual(['threads', 'calendar']);
  });

  it('does not offer a calendar that only holds channel meetings', () => {
    const meeting = ev({
      kind: 31923,
      tags: [
        ['d', 'b'],
        ['h', 'room1']
      ]
    });
    expect(sectionsWithContent([meeting], ok)).toEqual([]);
  });
});

describe('hostSectionOf', () => {
  it('accepts only known section ids', () => {
    expect(hostSectionOf('articles')).toBe('articles');
    expect(hostSectionOf('constructor')).toBeNull();
    expect(hostSectionOf(null)).toBeNull();
  });
});
