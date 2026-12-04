/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { eventStore, loadWasmVerifier } from '$lib/stores/nostr-infrastructure.svelte';

const sign = (/** @type {string} */ content) =>
  finalizeEvent({ kind: 1, created_at: 1_700_000_000, tags: [], content }, generateSecretKey());
// A second relay's copy: a fresh object, so nostr-tools' per-object verdict is gone.
const copy = (/** @type {any} */ event, patch = {}) => ({
  ...JSON.parse(JSON.stringify(event)),
  ...patch
});

describe('eventStore signature checks', () => {
  it('does not verify a copy of an event it already holds, and keeps the stored one', () => {
    const stored = /** @type {any} */ (eventStore.add(sign('once')));
    // Unverifiable on its own: only a skipped check lets this through.
    const duplicate = copy(stored, { sig: '00'.repeat(64) });
    expect(eventStore.add(duplicate)).toBe(stored);
    expect(eventStore.getEvent(stored.id)?.sig).toBe(stored.sig);
  });

  it('still rejects an unknown event with a bad signature', () => {
    const forged = copy(sign('forged'), { sig: '00'.repeat(64) });
    expect(eventStore.add(forged)).toBeNull();
    expect(eventStore.hasEvent(forged.id)).toBe(false);
  });

  it('judges the same way once the WebAssembly verifier has loaded', async () => {
    await loadWasmVerifier();
    const good = sign('wasm');
    expect(eventStore.add(copy(good))).toMatchObject({ id: good.id });
    expect(eventStore.add(copy(sign('wasm forged'), { sig: '00'.repeat(64) }))).toBeNull();
    // A tampered body under a real id and signature: the id hash is checked too.
    expect(eventStore.add(copy(sign('wasm body'), { content: 'changed' }))).toBeNull();
  });
});
