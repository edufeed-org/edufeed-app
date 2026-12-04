/** @vitest-environment node */
import { describe, it, expect, vi } from 'vitest';
import { validateCalendarEvent } from '$lib/helpers/eventValidation.js';

const event = (/** @type {string} */ tz) => ({
  kind: 31923,
  pubkey: 'a'.repeat(64),
  tags: [
    ['d', 'x'],
    ['title', 'T'],
    ['start', '1700000000'],
    ['start_tzid', tz]
  ]
});

describe('calendar timezone validation', () => {
  it('asks Intl once per timezone, valid or not, and keeps the verdicts', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat');
    for (let i = 0; i < 5; i++) {
      expect(validateCalendarEvent(event('Europe/Vienna'))).toBe(true);
      expect(validateCalendarEvent(event('Not/AZone'))).toBe(false);
    }
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});
