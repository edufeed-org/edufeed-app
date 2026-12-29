/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { addSeenRelay } from 'applesauce-core/helpers';
import { hostEvents, sectionsWithContent, hostSectionOf } from '$lib/groups/host-content.js';

const HOST = 'wss://host.example/';
const ev = (/** @type {any} */ o, relay = HOST) => {
  const event = { id: Math.random().toString(36).slice(2), pubkey: 'a'.repeat(64), tags: [], ...o };
  addSeenRelay(event, relay);
  return event;
};
const meeting = () =>
  ev({
    kind: 31923,
    tags: [
      ['d', 'b'],
      ['h', 'room1']
    ]
  });

describe('hostEvents', () => {
  it("keeps the section's kinds that this host sent", () => {
    const thread = ev({ kind: 11 });
    const article = ev({ kind: 30023 });
    const elsewhere = ev({ kind: 11 }, 'wss://other.example/');
    expect(hostEvents([thread, article, elsewhere], 'threads', HOST)).toEqual([thread]);
  });

  it('leaves channel meetings to their channel', () => {
    const open = ev({ kind: 31923, tags: [['d', 'a']] });
    expect(hostEvents([open, meeting()], 'calendar', HOST)).toEqual([open]);
  });
});

describe('sectionsWithContent', () => {
  it('names the sections a probe found something for, in display order', () => {
    const events = [ev({ kind: 31923, tags: [['d', 'a']] }), ev({ kind: 11 })];
    expect(sectionsWithContent(events, HOST)).toEqual(['threads', 'calendar']);
  });

  it('does not offer a calendar that only holds channel meetings', () => {
    expect(sectionsWithContent([meeting()], HOST)).toEqual([]);
  });
});

describe('hostSectionOf', () => {
  it('accepts only known section ids', () => {
    expect(hostSectionOf('articles')).toBe('articles');
    expect(hostSectionOf('constructor')).toBeNull();
    expect(hostSectionOf(null)).toBeNull();
  });
});
