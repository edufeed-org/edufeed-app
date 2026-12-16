// Per-device call preferences, kept in localStorage: remembered mic /
// speaker / camera, browser audio processing flags, per-person playback
// volume, the camera and screen share quality presets, whether the chat sits beside
// the call and the camera background effect. These are conveniences for
// this browser only — every read falls back to a default and every write is
// best effort, because storage can be blocked (private mode, cleared site
// data) and a call must still work without it.

import { parseBackgroundEffect } from '$lib/groups/call-background.js';

const PREFIX = 'edufeed:call:';
const DEVICE_KEYS = {
  audioinput: 'micDeviceId',
  audiooutput: 'speakerDeviceId',
  videoinput: 'cameraDeviceId'
};

/** @param {string} key */
function read(key) {
  try {
    return localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

/** @param {string} key @param {string | null} value */
function write(key, value) {
  try {
    if (value === null) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, value);
  } catch {
    // best effort
  }
}

/** @param {string} key @param {any} fallback */
function readJson(key, fallback) {
  const raw = read(key);
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

/**
 * @param {MediaDeviceKind} kind
 * @returns {string | null}
 */
export function getPreferredDevice(kind) {
  const key = DEVICE_KEYS[kind];
  return key ? read(key) || null : null;
}

/** @param {MediaDeviceKind} kind @param {string} deviceId */
export function rememberDevice(kind, deviceId) {
  const key = DEVICE_KEYS[kind];
  if (key) write(key, deviceId || null);
}

/** @typedef {{noiseSuppression: boolean, echoCancellation: boolean, autoGainControl: boolean}} AudioProcessing */

/** @type {AudioProcessing} */
const PROCESSING_DEFAULTS = {
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true
};

/** @returns {AudioProcessing} */
export function getAudioProcessing() {
  const stored = readJson('audioProcessing', {});
  /** @type {AudioProcessing} */
  const result = { ...PROCESSING_DEFAULTS };
  for (const key of /** @type {(keyof AudioProcessing)[]} */ (Object.keys(PROCESSING_DEFAULTS))) {
    if (typeof stored[key] === 'boolean') result[key] = stored[key];
  }
  return result;
}

/**
 * @param {Partial<AudioProcessing>} partial
 * @returns {AudioProcessing}
 */
export function setAudioProcessing(partial) {
  const next = { ...getAudioProcessing(), ...partial };
  write('audioProcessing', JSON.stringify(next));
  return next;
}

/**
 * Capture options for the microphone. Mono on purpose: a stereo interface
 * that only fills one channel otherwise publishes one-sided audio.
 */
export function micCaptureOptions() {
  const deviceId = getPreferredDevice('audioinput');
  return {
    ...(deviceId ? { deviceId } : {}),
    ...getAudioProcessing(),
    channelCount: 1
  };
}

/**
 * Camera presets: capture size and frame rate plus the bitrate cap of the
 * top layer (livekit's VideoPresets h360/h540/h720). An upload larger than
 * the line carries queues up and the picture arrives late, so the default is
 * 540p (about 1.4 Mbit/s with livekit's 180p and 360p simulcast layers)
 * rather than livekit's implicit 720p30 (about 2.3 Mbit/s).
 */
export const CAMERA_QUALITIES = {
  '360p': { width: 640, height: 360, frameRate: 20, maxBitrate: 450_000 },
  '540p': { width: 960, height: 540, frameRate: 25, maxBitrate: 800_000 },
  '720p': { width: 1280, height: 720, frameRate: 30, maxBitrate: 1_700_000 }
};

/** @typedef {keyof typeof CAMERA_QUALITIES} CameraQuality */

/** @returns {CameraQuality} */
export function getCameraQuality() {
  const stored = read('cameraQuality');
  return stored && stored in CAMERA_QUALITIES ? /** @type {CameraQuality} */ (stored) : '540p';
}

/** @param {string} quality */
export function setCameraQuality(quality) {
  if (quality in CAMERA_QUALITIES) write('cameraQuality', quality);
}

export function cameraCaptureOptions() {
  const deviceId = getPreferredDevice('videoinput');
  const { width, height, frameRate } = CAMERA_QUALITIES[getCameraQuality()];
  return { ...(deviceId ? { deviceId } : {}), resolution: { width, height, frameRate } };
}

/** Publish options for the camera track: the preset's bitrate cap. */
export function cameraPublishOptions() {
  const { maxBitrate, frameRate } = CAMERA_QUALITIES[getCameraQuality()];
  return { videoEncoding: { maxBitrate, maxFramerate: frameRate } };
}

/** Playback volume per pubkey, 0..2 (Web Audio gain; 1 = unchanged). */
/** @param {string} pubkey */
export function getParticipantVolume(pubkey) {
  const volumes = readJson('volumes', {});
  const value = volumes[pubkey];
  return typeof value === 'number' && Number.isFinite(value) ? clampVolume(value) : 1;
}

/** @param {string} pubkey @param {number} volume */
export function setParticipantVolume(pubkey, volume) {
  const volumes = readJson('volumes', {});
  const value = clampVolume(volume);
  if (value === 1) delete volumes[pubkey];
  else volumes[pubkey] = value;
  write('volumes', JSON.stringify(volumes));
  return value;
}

/** @param {number} value */
function clampVolume(value) {
  return Math.min(2, Math.max(0, Number(value) || 0));
}

/**
 * Screen share presets: resolution + frame rate + bitrate cap. Text-heavy
 * teaching content (slides, code) wants resolution over motion; video wants
 * fps. maxBitrate is livekit's ScreenSharePresets value for the same size
 * and rate (1440p30 = its 'original' preset); without it livekit encodes
 * every share at 1080p15 / 2.5 Mbit/s, whatever was captured.
 */
export const SCREEN_SHARE_QUALITIES = {
  // Data saving for weak connections: text stays readable, motion does not.
  '720p5': { width: 1280, height: 720, frameRate: 5, maxBitrate: 800_000 },
  '720p15': { width: 1280, height: 720, frameRate: 15, maxBitrate: 1_500_000 },
  '1080p15': { width: 1920, height: 1080, frameRate: 15, maxBitrate: 2_500_000 },
  '1080p30': { width: 1920, height: 1080, frameRate: 30, maxBitrate: 5_000_000 },
  '1440p30': { width: 2560, height: 1440, frameRate: 30, maxBitrate: 7_000_000 }
};

/** @typedef {keyof typeof SCREEN_SHARE_QUALITIES} ScreenShareQuality */

/** @returns {ScreenShareQuality} */
export function getScreenShareQuality() {
  const stored = read('screenShareQuality');
  return stored && stored in SCREEN_SHARE_QUALITIES
    ? /** @type {ScreenShareQuality} */ (stored)
    : '1080p15';
}

/** The chosen share preset as capture resolution (no bitrate). */
export function screenShareResolution() {
  const { width, height, frameRate } = SCREEN_SHARE_QUALITIES[getScreenShareQuality()];
  return { width, height, frameRate };
}

/** Publish options for a screen share: the preset's frame rate and bitrate. */
export function screenSharePublishOptions() {
  const { maxBitrate, frameRate } = SCREEN_SHARE_QUALITIES[getScreenShareQuality()];
  return { screenShareEncoding: { maxBitrate, maxFramerate: frameRate } };
}

/** @param {string} quality */
export function setScreenShareQuality(quality) {
  if (quality in SCREEN_SHARE_QUALITIES) write('screenShareQuality', quality);
}

/**
 * The stage layout ('grid' | 'focus' | 'side' | 'speaker', see
 * groups/call-layout.js) and how many tiles a grid page holds, both as
 * last chosen on this device.
 */
export const TILE_CAPS = /** @type {const} */ ([9, 16, 25]);
const LAYOUTS = ['grid', 'focus', 'side', 'speaker'];

/** @returns {'grid' | 'focus' | 'side' | 'speaker'} */
export function getCallLayout() {
  const stored = read('layout');
  return stored && LAYOUTS.includes(stored)
    ? /** @type {'grid' | 'focus' | 'side' | 'speaker'} */ (stored)
    : 'grid';
}

/** @param {string} layout */
export function setCallLayout(layout) {
  if (LAYOUTS.includes(layout)) write('layout', layout);
}

/** @returns {9 | 16 | 25} */
export function getTileCap() {
  const stored = Number(read('tileCap'));
  return /** @type {9 | 16 | 25} */ (TILE_CAPS.includes(/** @type {any} */ (stored)) ? stored : 16);
}

/** @param {number} cap */
export function setTileCap(cap) {
  if (TILE_CAPS.includes(/** @type {any} */ (cap))) write('tileCap', String(cap));
}

/**
 * "Ton teilen": whether a screen share also carries the tab's / system's
 * sound. Off by default — the browser then never offers audio in the picker.
 */
export function getScreenShareAudio() {
  return read('screenShareAudio') === '1';
}

/** @param {boolean} enabled */
export function setScreenShareAudio(enabled) {
  write('screenShareAudio', enabled ? '1' : '0');
}

/**
 * Breakout rooms: whether the host's client seats people who join the main
 * room while a session runs ("Nachzügler automatisch verteilen"). Null until
 * chosen once — the dialog then defaults it from the assignment mode.
 * @returns {boolean | null}
 */
export function getBreakoutAutoAssign() {
  const raw = read('breakoutAutoAssign');
  return raw === '1' ? true : raw === '0' ? false : null;
}

/** @param {boolean} enabled */
export function setBreakoutAutoAssign(enabled) {
  write('breakoutAutoAssign', enabled ? '1' : '0');
}

/**
 * "Teilnehmende sehen die Räume und können selbst beitreten": on unless
 * this device chose otherwise (the host keeps the assignment to themselves).
 */
export function getBreakoutSelfJoin() {
  return read('breakoutSelfJoin') !== '0';
}

/** @param {boolean} enabled */
export function setBreakoutSelfJoin(enabled) {
  write('breakoutSelfJoin', enabled ? '1' : '0');
}

/** Wide screens: chat as a column beside the call stage (off = stage only). */
// Open by default (QA 2026-10-02 C3: a closed chat had to be found first);
// an explicit toggle either way is remembered on this device.
export function getChatBeside() {
  return read('chatBeside') !== '0';
}

/** @param {boolean} beside */
export function setChatBeside(beside) {
  write('chatBeside', beside ? '1' : '0');
}

/** @typedef {{audio: boolean, video: boolean}} JoinMedia */

/**
 * The pre-join lobby's "join with microphone / camera on" toggles, as last
 * chosen on this device. First visit: mic on, camera off — the lobby shows
 * both, so nothing goes on air unseen.
 * @returns {JoinMedia}
 */
export function getJoinMedia() {
  const stored = readJson('joinMedia', {});
  return {
    audio: typeof stored.audio === 'boolean' ? stored.audio : true,
    video: typeof stored.video === 'boolean' ? stored.video : false
  };
}

/** @param {JoinMedia} media */
export function setJoinMedia(media) {
  write('joinMedia', JSON.stringify({ audio: !!media.audio, video: !!media.video }));
}

/** Camera background effect ('none' | 'blur' | 'custom' | 'preset:<id>'). */
export function getBackgroundEffect() {
  return parseBackgroundEffect(read('background'));
}

/** @param {string} effect */
export function setBackgroundEffect(effect) {
  write('background', parseBackgroundEffect(effect));
}

/** The own background image (downscaled JPEG data URL), or null. */
export function getCustomBackground() {
  return read('backgroundImage') || null;
}

/**
 * Keep the own background image on this device. Returns false when storage
 * refused it (full, blocked) — the caller tells the user instead of silently
 * losing the image on the next call.
 * @param {string} dataUrl
 */
export function setCustomBackground(dataUrl) {
  try {
    localStorage.setItem(PREFIX + 'backgroundImage', dataUrl);
    return true;
  } catch {
    return false;
  }
}
