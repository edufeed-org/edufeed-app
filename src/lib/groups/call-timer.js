// Call timer on the wire (LiveKit data, topic "edufeed.call"). A host or
// co-host times a phase of the meeting for everyone in the room:
//   { t: 'timer', left: <ms>, label?: <phase name> }   start, or the rest to a late joiner
//   { t: 'timer', left: 0 }                            stop
// `left` and not an end time: every client counts from its own clock, so
// clocks that differ do not shift the countdown. Receivers honour it only
// from a seat with a relay-signed role (livekit-connection handleSignal).

export const TIMER_MAX_MS = 3 * 60 * 60 * 1000;
export const TIMER_LABEL_MAX = 60;

/** @param {unknown} left */
const validLeft = (left) =>
  typeof left === 'number' && Number.isFinite(left) && left >= 0 && left <= TIMER_MAX_MS;

/**
 * The data message for a timer, or null when the duration is not one we send.
 * @param {number} left ms; 0 stops
 * @param {string} [label]
 */
export function timerPayload(left, label = '') {
  if (!validLeft(left)) return null;
  const name = String(label ?? '')
    .trim()
    .slice(0, TIMER_LABEL_MAX);
  return left > 0 && name ? { t: 'timer', left, label: name } : { t: 'timer', left };
}

/**
 * @param {any} msg
 * @returns {{ left: number, label: string } | null}
 */
export function parseTimerPayload(msg) {
  if (msg?.t !== 'timer' || !validLeft(msg.left)) return null;
  const label = typeof msg.label === 'string' ? msg.label.trim().slice(0, TIMER_LABEL_MAX) : '';
  return { left: msg.left, label };
}
