// @ts-nocheck
/**
 * A scheduled meeting can be announced with a chat message (kind 9) that
 * names it by `a` tag, so clients that do not draw calendar events in the
 * chat still show something. Here the meeting's own card stands for both.
 *
 * @vitest-environment node
 */
import { describe, it, expect } from 'vitest';
import { announcedCoordinate, withoutMeetingAnnouncements } from '$lib/groups/meetings.js';

const ME = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const meeting = {
  id: 'm1',
  kind: 31923,
  pubkey: ME,
  tags: [
    ['d', 'meeting-1'],
    ['h', 'g1']
  ]
};
const COORD = `31923:${ME}:meeting-1`;
const note = (id, pubkey, coordinate) => ({
  id,
  kind: 9,
  pubkey,
  content: 'Neuer Termin',
  tags: [['h', 'g1'], ...(coordinate ? [['a', coordinate, 'wss://r/']] : [])]
});

describe('announcedCoordinate', () => {
  it('reads the meeting a chat message announces', () => {
    expect(announcedCoordinate(note('n', ME, COORD))).toBe(COORD);
  });
  it('is null for ordinary messages, other kinds and other a-tags', () => {
    expect(announcedCoordinate(note('n', ME))).toBeNull();
    expect(announcedCoordinate(note('n', ME, `30023:${ME}:article`))).toBeNull();
    expect(announcedCoordinate(meeting)).toBeNull();
    expect(announcedCoordinate(null)).toBeNull();
  });
});

describe('withoutMeetingAnnouncements', () => {
  it('drops the announcement of a meeting that is in the list', () => {
    const plain = note('plain', ME);
    expect(withoutMeetingAnnouncements([plain, meeting, note('n', ME, COORD)])).toEqual([
      plain,
      meeting
    ]);
  });
  it('keeps it when the meeting is not there (deleted, or outside the window)', () => {
    const n = note('n', ME, COORD);
    expect(withoutMeetingAnnouncements([n])).toEqual([n]);
  });
  it("keeps someone else's message naming the meeting: only the organiser's is the announcement", () => {
    const n = note('n', OTHER, COORD);
    expect(withoutMeetingAnnouncements([meeting, n])).toEqual([meeting, n]);
  });
});
