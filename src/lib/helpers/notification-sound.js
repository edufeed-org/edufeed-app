/**
 * The new-message sound: two soft sine notes from the Web Audio API, so there
 * is no audio file to host or license.
 */

/** @type {AudioContext | undefined} */
let context;

/**
 * The audio context, started. Browsers suspend audio until the page had a
 * click or key press; a page that never had one stays silent.
 * @returns {AudioContext | undefined}
 */
function ready() {
  const AudioContextClass = window.AudioContext ?? /** @type {any} */ (window).webkitAudioContext;
  if (!AudioContextClass) return undefined;
  context ??= new AudioContextClass();
  if (context.state === 'suspended') context.resume().catch(() => {});
  return context;
}

/** Call from a click or key press: audio is unblocked from then on. */
export function primeNotificationSound() {
  try {
    ready();
  } catch {
    /* no audio device */
  }
}

export function playNotificationSound() {
  try {
    const audio = ready();
    if (!audio) return;
    const start = audio.currentTime;
    for (const [frequency, at] of [
      [880, 0],
      [1174.66, 0.12]
    ]) {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + at);
      gain.gain.exponentialRampToValueAtTime(0.15, start + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.35);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start + at);
      oscillator.stop(start + at + 0.4);
    }
  } catch {
    /* no audio device: stay silent */
  }
}
