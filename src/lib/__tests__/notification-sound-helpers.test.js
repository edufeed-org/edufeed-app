// @ts-nocheck

/**
 * The selectable new-message sounds and the user's own sound file.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  NOTIFICATION_SOUNDS,
  normalizeNotificationSound,
  playNotificationSound,
  saveCustomSound,
  hasCustomSound,
  CUSTOM_SOUND_MAX_BYTES
} from '$lib/helpers/notification-sound.js';

let oscillators;
let played;

beforeEach(() => {
  localStorage.clear();
  oscillators = 0;
  played = [];
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn()
  });
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      currentTime = 0;
      destination = {};
      createOscillator() {
        oscillators++;
        return {
          frequency: param(),
          connect: (node) => node,
          start: vi.fn(),
          stop: vi.fn()
        };
      }
      createGain() {
        return { gain: param(), connect: (node) => node };
      }
    }
  );
  vi.stubGlobal(
    'Audio',
    class {
      constructor(src) {
        this.src = src;
      }
      play() {
        played.push(this.src);
        return Promise.resolve();
      }
    }
  );
});
afterEach(() => vi.unstubAllGlobals());

const file = (bytes, type = 'audio/mpeg') =>
  new File([new Uint8Array(bytes)], 'sound.mp3', { type });

describe('notification sounds', () => {
  it('offers built-in sounds and the own file, and falls back to the first for anything else', () => {
    expect(NOTIFICATION_SOUNDS).toEqual(['chime', 'ping', 'uhoh', 'custom']);
    expect(normalizeNotificationSound('uhoh')).toBe('uhoh');
    expect(normalizeNotificationSound('nonsense')).toBe('chime');
    expect(normalizeNotificationSound(undefined)).toBe('chime');
  });

  it('plays every built-in sound from the synthesizer', () => {
    for (const sound of ['chime', 'ping', 'uhoh']) {
      oscillators = 0;
      playNotificationSound(sound);
      expect(oscillators, sound).toBeGreaterThan(0);
    }
    expect(played).toEqual([]);
  });

  it('plays the own file once one is stored, and the default sound until then', async () => {
    playNotificationSound('custom');
    expect(played).toEqual([]);
    expect(oscillators).toBeGreaterThan(0);

    expect(await saveCustomSound(file(100))).toEqual({ ok: true });
    expect(hasCustomSound()).toBe(true);
    oscillators = 0;
    playNotificationSound('custom');
    expect(played).toHaveLength(1);
    expect(played[0].startsWith('data:audio/mpeg;base64,')).toBe(true);
    expect(oscillators).toBe(0);
  });

  it('refuses a file that is not audio or is too large', async () => {
    expect(await saveCustomSound(file(100, 'image/png'))).toEqual({ ok: false, reason: 'type' });
    expect(await saveCustomSound(file(CUSTOM_SOUND_MAX_BYTES + 1))).toEqual({
      ok: false,
      reason: 'size'
    });
    expect(hasCustomSound()).toBe(false);
  });
});
