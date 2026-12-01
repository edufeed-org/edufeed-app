/**
 * The new-message sound. The built-in ones are synthesized with the Web Audio
 * API, so there is no audio file to host or license; 'custom' plays a file
 * the user picked, kept on this device only.
 */

/** Selectable sounds; the first is the default. */
export const NOTIFICATION_SOUNDS = /** @type {const} */ (['chime', 'ping', 'uhoh', 'custom']);
/** @typedef {typeof NOTIFICATION_SOUNDS[number]} NotificationSound */

/** A short clip is a few dozen KB; the cap keeps localStorage (about 5 MB) usable. */
export const CUSTOM_SOUND_MAX_BYTES = 300 * 1024;
const CUSTOM_SOUND_KEY = 'notification-sound:custom';

/**
 * Notes of the built-in sounds: start/end frequency (a glide when they
 * differ), start offset and length in seconds.
 * @type {Record<string, Array<{from: number, to: number, at: number, length: number, type?: OscillatorType}>>}
 */
const TONES = {
  chime: [
    { from: 880, to: 880, at: 0, length: 0.35 },
    { from: 1174.66, to: 1174.66, at: 0.12, length: 0.35 }
  ],
  ping: [{ from: 1318.51, to: 1318.51, at: 0, length: 0.6 }],
  // Two sliding notes, the second lower: "uh-oh".
  uhoh: [
    { from: 740, to: 830, at: 0, length: 0.16, type: 'triangle' },
    { from: 600, to: 494, at: 0.24, length: 0.3, type: 'triangle' }
  ]
};

/**
 * @param {unknown} value
 * @returns {NotificationSound}
 */
export function normalizeNotificationSound(value) {
  return NOTIFICATION_SOUNDS.includes(/** @type {any} */ (value))
    ? /** @type {NotificationSound} */ (value)
    : NOTIFICATION_SOUNDS[0];
}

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

/** @returns {string | null} the user's own sound as a data URL */
function customSound() {
  try {
    return localStorage.getItem(CUSTOM_SOUND_KEY);
  } catch {
    return null;
  }
}

export function hasCustomSound() {
  return Boolean(customSound());
}

/**
 * Keep the user's own sound file on this device.
 * @param {File} file
 * @returns {Promise<{ok: true} | {ok: false, reason: 'type' | 'size' | 'storage'}>}
 */
export async function saveCustomSound(file) {
  if (!file.type.startsWith('audio/')) return { ok: false, reason: 'type' };
  if (file.size > CUSTOM_SOUND_MAX_BYTES) return { ok: false, reason: 'size' };
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    localStorage.setItem(CUSTOM_SOUND_KEY, dataUrl);
    return { ok: true };
  } catch {
    return { ok: false, reason: 'storage' };
  }
}

/** @param {string} [sound] one of NOTIFICATION_SOUNDS */
export function playNotificationSound(sound) {
  try {
    const own = sound === 'custom' ? customSound() : null;
    if (own) {
      new Audio(own).play().catch(() => {});
      return;
    }
    const audio = ready();
    if (!audio) return;
    const start = audio.currentTime;
    // 'custom' without a stored file falls back to the default sound.
    for (const note of TONES[sound ?? ''] ?? TONES[NOTIFICATION_SOUNDS[0]]) {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      if (note.type) oscillator.type = note.type;
      oscillator.frequency.setValueAtTime(note.from, start + note.at);
      if (note.to !== note.from)
        oscillator.frequency.exponentialRampToValueAtTime(note.to, start + note.at + note.length);
      gain.gain.setValueAtTime(0.0001, start + note.at);
      gain.gain.exponentialRampToValueAtTime(0.15, start + note.at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + note.at + note.length);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start + note.at);
      oscillator.stop(start + note.at + note.length + 0.05);
    }
  } catch {
    /* no audio device: stay silent */
  }
}
