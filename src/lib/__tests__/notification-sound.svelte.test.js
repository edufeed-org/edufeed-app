// @ts-nocheck

/**
 * A sound for every new message while the tab is hidden, and the unread
 * count in the tab title.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { flushSync } from 'svelte';

const h = vi.hoisted(() => ({
  settings: { notificationSoundEnabled: true, notificationSound: 'uhoh' },
  play: vi.fn(),
  prime: vi.fn()
}));
vi.mock('$lib/stores/app-settings.svelte.js', () => ({ appSettings: h.settings }));
vi.mock('$lib/helpers/notification-sound.js', () => ({
  playNotificationSound: h.play,
  primeNotificationSound: h.prime
}));
vi.mock('$lib/services/dm-service.svelte.js', async () => {
  const fakes = await import('./__mocks__/notification-sound-fakes.svelte.js');
  return {
    getKnownDmConversations: fakes.getKnown,
    getUnreadDmCount: fakes.getDmCount
  };
});
vi.mock('$lib/services/inbox-service.svelte.js', async () => {
  const fakes = await import('./__mocks__/notification-sound-fakes.svelte.js');
  return { getUnreadCount: fakes.getInboxCount };
});
vi.mock('$lib/groups/joined-unread.svelte.js', async () => {
  const fakes = await import('./__mocks__/notification-sound-fakes.svelte.js');
  return { unreadConversations: fakes.getChannels, latestIncomingAt: fakes.getLatest };
});

import * as fakes from './__mocks__/notification-sound-fakes.svelte.js';
import {
  startNotificationSound,
  stopNotificationSound
} from '$lib/services/notification-sound.svelte.js';

const ME = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const NOW = Math.floor(Date.now() / 1000);

function setHidden(hidden) {
  Object.defineProperty(document, 'visibilityState', {
    value: hidden ? 'hidden' : 'visible',
    configurable: true
  });
}
const dm = (created_at, from = OTHER) => ({
  id: 'conv',
  participants: [ME, from],
  lastMessage: { pubkey: from, created_at }
});

beforeEach(() => {
  h.play.mockClear();
  h.prime.mockClear();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  h.settings.notificationSoundEnabled = true;
  fakes.reset();
  document.title = 'Edufeed';
  setHidden(true);
});
afterEach(() => {
  stopNotificationSound();
  vi.restoreAllMocks();
});

function start() {
  startNotificationSound(ME);
  flushSync();
}

describe('notification sound', () => {
  it('stays silent for what is already unread at start', () => {
    fakes.setChannels([{ pointer: { id: 'a', relay: 'wss://r/' }, at: NOW - 60 }]);
    start();
    expect(h.play).not.toHaveBeenCalled();
  });

  it('plays the chosen sound for a new channel message while the tab is hidden', () => {
    start();
    fakes.setChannels([{ pointer: { id: 'a', relay: 'wss://r/' }, at: NOW + 10 }]);
    flushSync();
    expect(h.play).toHaveBeenCalledTimes(1);
    expect(h.play).toHaveBeenCalledWith('uhoh');
  });

  it('plays for a new direct message, not for my own', () => {
    start();
    fakes.setKnown([dm(NOW + 10, ME)]);
    flushSync();
    expect(h.play).not.toHaveBeenCalled();
    fakes.setKnown([dm(NOW + 20)]);
    flushSync();
    expect(h.play).toHaveBeenCalledTimes(1);
  });

  it('stays silent while the tab is visible or the sound is switched off', () => {
    setHidden(false);
    start();
    fakes.setChannels([{ pointer: { id: 'a', relay: 'wss://r/' }, at: NOW + 10 }]);
    flushSync();
    setHidden(true);
    h.settings.notificationSoundEnabled = false;
    fakes.setChannels([{ pointer: { id: 'a', relay: 'wss://r/' }, at: NOW + 20 }]);
    flushSync();
    expect(h.play).not.toHaveBeenCalled();
  });

  it('plays in a visible tab whose window has lost focus', () => {
    setHidden(false);
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    start();
    fakes.setChannels([{ pointer: { id: 'a', relay: 'wss://r/' }, at: NOW + 10 }]);
    flushSync();
    expect(h.play).toHaveBeenCalledTimes(1);
  });

  it('plays for a message the open channel has already marked read', () => {
    setHidden(false);
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    start();
    fakes.setLatest(NOW + 10);
    flushSync();
    expect(h.play).toHaveBeenCalledTimes(1);
  });

  it('unblocks audio on the first click', () => {
    start();
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('pointerdown'));
    expect(h.prime).toHaveBeenCalledTimes(1);
  });

  it('does not play again when the same message is reported twice', () => {
    start();
    fakes.setChannels([{ pointer: { id: 'a', relay: 'wss://r/' }, at: NOW + 10 }]);
    flushSync();
    fakes.setChannels([{ pointer: { id: 'a', relay: 'wss://r/' }, at: NOW + 10 }]);
    flushSync();
    expect(h.play).toHaveBeenCalledTimes(1);
  });
});

describe('tab title count', () => {
  it('counts unread channels, direct messages and inbox items', () => {
    start();
    expect(document.title).toBe('Edufeed');
    fakes.setChannels([{ pointer: { id: 'a', relay: 'wss://r/' }, at: NOW - 60 }]);
    fakes.setCounts({ dm: 2, inbox: 3 });
    flushSync();
    expect(document.title).toBe('(6) Edufeed');
  });

  it('removes the count on stop', () => {
    fakes.setCounts({ dm: 1, inbox: 0 });
    start();
    expect(document.title).toBe('(1) Edufeed');
    stopNotificationSound();
    expect(document.title).toBe('Edufeed');
  });
});
