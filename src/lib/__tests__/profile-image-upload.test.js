// @ts-nocheck
/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const state = vi.hoisted(() => ({ eligible: false, enabled: true }));
const uploadWithFallback = vi.hoisted(() => vi.fn());

vi.mock('$lib/helpers/blossom-upload.js', () => ({ uploadWithFallback }));
vi.mock('$lib/stores/blossom-eligibility.svelte.js', () => ({
  isBlossomEligible: () => state.eligible
}));
vi.mock('$lib/stores/config.svelte.js', () => ({
  runtimeConfig: {
    get blossom() {
      return { profileImageUpload: state.enabled };
    },
    defaultBlossomServers: ['https://b.example/']
  }
}));

import { uploadProfileImage } from '$lib/helpers/profile-image-upload.js';

const FILE = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' });
const signer = {
  signEvent: vi.fn(async (t) => ({ ...t, id: 'i', sig: 's', pubkey: 'p'.repeat(64) }))
};
const PUBLIC = {
  blob: { url: 'https://public.example/x', sha256: 'x' },
  serverUrl: 'https://public.example'
};

describe('uploadProfileImage', () => {
  let fetchSpy;
  beforeEach(() => {
    state.eligible = false;
    state.enabled = true;
    uploadWithFallback.mockReset().mockResolvedValue(PUBLIC);
    signer.signEvent.mockClear();
    vi.stubGlobal('location', { origin: 'https://app.example' });
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          url: 'https://b.example/ab.webp',
          sha256: 'ab',
          size: 5,
          type: 'image/webp'
        }),
        { status: 200 }
      )
    );
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it('eligible accounts upload directly with their own key', async () => {
    state.eligible = true;
    expect(await uploadProfileImage(FILE, { signer, userPubkey: 'u' })).toBe(PUBLIC);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('deployments without the feature keep the old path', async () => {
    state.enabled = false;
    expect(await uploadProfileImage(FILE, { signer, userPubkey: 'u' })).toBe(PUBLIC);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('other accounts go through the app endpoint, signed over the file bytes', async () => {
    const result = await uploadProfileImage(FILE, { signer, userPubkey: 'u' });
    expect(result).toEqual({
      blob: { url: 'https://b.example/ab.webp', sha256: 'ab', size: 5, type: 'image/webp' },
      serverUrl: 'https://b.example/',
      fellBackFrom: null,
      reason: null
    });
    expect(uploadWithFallback).not.toHaveBeenCalled();

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://app.example/api/blossom/profile-image');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('image/png');
    const auth = JSON.parse(atob(init.headers.Authorization.slice(6)));
    const tag = (n) => auth.tags.find((t) => t[0] === n)?.[1];
    expect(tag('u')).toBe(url);
    expect(tag('method')).toBe('POST');
    const digest = await crypto.subtle.digest('SHA-256', await FILE.arrayBuffer());
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    expect(tag('payload')).toBe(hex);
  });

  it('falls back to the public path when the endpoint refuses or is down', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 429 }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await uploadProfileImage(FILE, { signer, userPubkey: 'u' })).toBe(PUBLIC);
    fetchSpy.mockRejectedValue(new Error('offline'));
    expect(await uploadProfileImage(FILE, { signer, userPubkey: 'u' })).toBe(PUBLIC);
    expect(uploadWithFallback).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });
});
