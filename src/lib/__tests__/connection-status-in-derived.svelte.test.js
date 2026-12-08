// @ts-nocheck
/** @vitest-environment jsdom */
/* eslint-disable no-undef -- runes are available in .svelte.test.js */
// A component that first touches a relay from inside a $derived (CalendarDropdown
// builds its store there, and the store sends a request) made the pool announce
// a new relay synchronously, and this service wrote its $state in that same
// call stack: state_unsafe_mutation, the calendar page threw.
import { describe, it, expect, vi } from 'vitest';
import { flushSync } from 'svelte';
import { BehaviorSubject } from 'rxjs';

// an async factory, not `await vi.hoisted(async …)`: in a .svelte.test.js that form loses its
// semicolon in the transform and the file no longer parses
vi.mock('$lib/stores/nostr-infrastructure.svelte', async () => {
  const { BehaviorSubject } = await import('rxjs');
  return { pool: { relays$: new BehaviorSubject(new Map()) } };
});
vi.mock('$lib/helpers/relay-helper.js', () => ({ getGroupsRelays: () => ['wss://new.example/'] }));
vi.mock('$lib/services/app-relay-service.svelte.js', () => ({ getAppRelaysForCategory: () => [] }));
vi.mock('$lib/helpers/signer-wait.js', () => ({ subscribeSlowSigns: () => {} }));

import {
  startConnectionStatus,
  getConnectionDetails
} from '$lib/services/connection-status.svelte.js';
import { pool } from '$lib/stores/nostr-infrastructure.svelte';

const { relays$ } = pool;

const relay = (url) => ({
  url,
  connected$: new BehaviorSubject(true),
  error$: new BehaviorSubject(null)
});

describe('connection status', () => {
  it('takes a relay that first appears while a $derived is being computed', async () => {
    startConnectionStatus();
    let read = () => 0;
    const cleanup = $effect.root(() => {
      const value = $derived.by(() => {
        relays$.next(new Map([['wss://new.example/', relay('wss://new.example/')]]));
        return 1;
      });
      read = () => value;
    });
    expect(() => read()).not.toThrow();
    await Promise.resolve();
    flushSync();
    expect(JSON.stringify(getConnectionDetails())).toContain('new.example');
    cleanup();
  });
});
