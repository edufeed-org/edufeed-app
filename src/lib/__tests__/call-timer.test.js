/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { timerPayload, parseTimerPayload, TIMER_MAX_MS } from '$lib/groups/call-timer.js';

describe('call timer wire format', () => {
  it('builds a start with a trimmed label and a stop without one', () => {
    expect(timerPayload(300_000, '  Gruppenarbeit ')).toEqual({
      t: 'timer',
      left: 300_000,
      label: 'Gruppenarbeit'
    });
    expect(timerPayload(60_000)).toEqual({ t: 'timer', left: 60_000 });
    expect(timerPayload(0, 'x')).toEqual({ t: 'timer', left: 0 });
  });

  it('refuses a duration that is no number, negative or too long', () => {
    expect(timerPayload(NaN)).toBeNull();
    expect(timerPayload(-1)).toBeNull();
    expect(timerPayload(TIMER_MAX_MS + 1)).toBeNull();
  });

  it('parses what it builds', () => {
    expect(parseTimerPayload(timerPayload(90_000, 'Pause'))).toEqual({
      left: 90_000,
      label: 'Pause'
    });
    expect(parseTimerPayload({ t: 'timer', left: 0 })).toEqual({ left: 0, label: '' });
  });

  it('drops malformed messages and cuts an overlong label', () => {
    expect(parseTimerPayload({ t: 'timer' })).toBeNull();
    expect(parseTimerPayload({ t: 'timer', left: '60' })).toBeNull();
    expect(parseTimerPayload({ t: 'timer', left: TIMER_MAX_MS + 1 })).toBeNull();
    expect(parseTimerPayload({ t: 'hand', left: 5 })).toBeNull();
    expect(parseTimerPayload({ t: 'timer', left: 5, label: 7 })).toEqual({ left: 5, label: '' });
    expect(parseTimerPayload({ t: 'timer', left: 5, label: 'x'.repeat(200) })?.label).toHaveLength(
      60
    );
  });
});
