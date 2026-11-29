// @ts-nocheck
/** @vitest-environment jsdom */
/**
 * openLive() — standing subscriptions that survive what the pool does not:
 * one leg per relay (a dead leg reopens on its own), and every leg reopened
 * at once when the tab comes back from a long sleep or the browser is online
 * again.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Subject } from 'rxjs';

const { opened } = vi.hoisted(() => ({ opened: [] }));
vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  pool: {
    relay: (url) => ({
      subscription: (filters) => {
        const stream = new Subject();
        opened.push({ url, filters, stream });
        return stream;
      }
    })
  }
}));

import { openLive, WAKE_AFTER_HIDDEN_MS } from '$lib/services/live-subscription.js';

const A = 'wss://a.example/';
const B = 'wss://b.example/';
const FILTERS = [{ kinds: [1], since: 100 }];

function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('openLive', () => {
  let stop;
  beforeEach(() => {
    vi.useFakeTimers();
    opened.length = 0;
    setVisibility('visible');
  });
  afterEach(() => {
    stop?.();
    vi.useRealTimers();
  });

  it('opens one subscription per relay with the given filters and passes values on', () => {
    const onValue = vi.fn();
    stop = openLive([A, B], FILTERS, onValue);
    expect(opened.map((o) => o.url)).toEqual([A, B]);
    expect(opened[0].filters).toEqual(FILTERS);
    opened[1].stream.next({ id: 'x' });
    opened[1].stream.next('EOSE');
    expect(onValue).toHaveBeenCalledWith({ id: 'x' });
    expect(onValue).toHaveBeenCalledWith('EOSE');
  });

  it('a leg that errors reopens alone; the other relay is left untouched', () => {
    const onValue = vi.fn();
    stop = openLive([A, B], FILTERS, onValue);
    opened[0].stream.error(new Error('gone'));
    vi.advanceTimersByTime(5_000);
    expect(opened.map((o) => o.url)).toEqual([A, B, A]);
    opened[2].stream.next({ id: 'after' });
    expect(onValue).toHaveBeenCalledWith({ id: 'after' });
  });

  it('awaits beforeReopen(url) before a reopen, never before the first open', async () => {
    const beforeReopen = vi.fn(() => Promise.resolve());
    stop = openLive([A], FILTERS, () => {}, { beforeReopen });
    expect(beforeReopen).not.toHaveBeenCalled();
    opened[0].stream.error(new Error('gone'));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(beforeReopen).toHaveBeenCalledWith(A);
    expect(opened).toHaveLength(2);
  });

  it('reopens every leg when the tab returns after a long sleep', () => {
    stop = openLive([A, B], FILTERS, () => {});
    setVisibility('hidden');
    vi.advanceTimersByTime(WAKE_AFTER_HIDDEN_MS + 1);
    setVisibility('visible');
    expect(opened.map((o) => o.url)).toEqual([A, B, A, B]);
    expect(opened[0].stream.observed).toBe(false);
    expect(opened[2].stream.observed).toBe(true);
  });

  it('a wake-up reopen waits for beforeReopen as well', async () => {
    const beforeReopen = vi.fn(() => Promise.resolve());
    stop = openLive([A], FILTERS, () => {}, { beforeReopen });
    window.dispatchEvent(new Event('online'));
    expect(opened).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(beforeReopen).toHaveBeenCalledWith(A);
    expect(opened).toHaveLength(2);
  });

  it('stopping while beforeReopen is pending opens nothing', async () => {
    let release;
    const beforeReopen = () => new Promise((r) => (release = r));
    stop = openLive([A], FILTERS, () => {}, { beforeReopen });
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    stop();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(opened).toHaveLength(1);
  });

  it('asks a filter function on every open, telling first opens from reopens', () => {
    const filters = vi.fn((reopened) => [{ kinds: [1059], ...(reopened ? { since: 5 } : {}) }]);
    stop = openLive([A], filters, () => {});
    expect(opened[0].filters).toEqual([{ kinds: [1059] }]);
    opened[0].stream.error(new Error('gone'));
    vi.advanceTimersByTime(5_000);
    expect(opened[1].filters).toEqual([{ kinds: [1059], since: 5 }]);
    window.dispatchEvent(new Event('online'));
    expect(opened[2].filters).toEqual([{ kinds: [1059], since: 5 }]);
  });

  it('a short look away reopens nothing', () => {
    stop = openLive([A], FILTERS, () => {});
    setVisibility('hidden');
    vi.advanceTimersByTime(WAKE_AFTER_HIDDEN_MS - 1);
    setVisibility('visible');
    expect(opened).toHaveLength(1);
  });

  it('reopens every leg when the browser comes back online', () => {
    stop = openLive([A], FILTERS, () => {});
    window.dispatchEvent(new Event('online'));
    expect(opened).toHaveLength(2);
  });

  it('stop closes every leg and ends reopening for good', () => {
    stop = openLive([A], FILTERS, () => {});
    opened[0].stream.error(new Error('gone'));
    stop();
    vi.advanceTimersByTime(120_000);
    window.dispatchEvent(new Event('online'));
    setVisibility('hidden');
    vi.advanceTimersByTime(WAKE_AFTER_HIDDEN_MS + 1);
    setVisibility('visible');
    expect(opened).toHaveLength(1);
  });
});
