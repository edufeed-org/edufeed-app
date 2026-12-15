/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { formatTimeOfDay, formatTimeZoneName } from '$lib/helpers/dates.js';

const start = Date.UTC(2027, 0, 15, 14, 0) / 1000; // 15:00 Berlin, 09:00 New York

describe('time helpers with an explicit zone', () => {
  it('formats the time of day in a given zone', () => {
    expect(formatTimeOfDay(start, 'America/New_York')).toBe('09:00');
    expect(formatTimeOfDay(start, 'Europe/Berlin')).toBe('15:00');
  });
  it('names the given zone, not the viewer zone', () => {
    expect(formatTimeZoneName(start, 'America/New_York')).not.toBe(
      formatTimeZoneName(start, 'Asia/Tokyo')
    );
    expect(formatTimeZoneName(start, 'America/New_York')).not.toBe('');
  });
  it('keeps the viewer zone without a zone argument', () => {
    expect(formatTimeOfDay(start)).toBe(formatTimeOfDay(start, undefined));
  });
});
