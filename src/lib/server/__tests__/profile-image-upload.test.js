// @ts-nocheck
/** @vitest-environment node */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { nip19 } from 'nostr-tools';
import {
  resolveProfileImageUploadConfig,
  sniffImageType,
  forwardProfileImage
} from '../profile-image-upload.js';

const SK = generateSecretKey();
const NSEC = nip19.nsecEncode(SK);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

describe('resolveProfileImageUploadConfig', () => {
  it('is off without an app key', () => {
    expect(resolveProfileImageUploadConfig({}).enabled).toBe(false);
    expect(
      resolveProfileImageUploadConfig({ DEFAULT_BLOSSOM_SERVERS: 'https://b.example/' }).enabled
    ).toBe(false);
  });

  it('is off with a key that cannot be parsed', () => {
    const cfg = resolveProfileImageUploadConfig({
      PROFILE_IMAGE_UPLOAD_NSEC: 'not-a-key',
      DEFAULT_BLOSSOM_SERVERS: 'https://b.example/'
    });
    expect(cfg.enabled).toBe(false);
  });

  it('takes the first deployment server and the Blossom size cap', () => {
    const cfg = resolveProfileImageUploadConfig({
      PROFILE_IMAGE_UPLOAD_NSEC: NSEC,
      DEFAULT_BLOSSOM_SERVERS: 'https://b.example/,https://other.example',
      BLOSSOM_MAX_FILE_SIZE: '1000'
    });
    expect(cfg.enabled).toBe(true);
    expect(cfg.server).toBe('https://b.example');
    expect(cfg.maxBytes).toBe(1000);
    expect(cfg.pubkey).toBe(getPublicKey(SK));
  });
});

describe('sniffImageType', () => {
  it.each([
    ['image/jpeg', [0xff, 0xd8, 0xff, 0xe0, 0, 0]],
    ['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
    ['image/gif', [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]],
    ['image/webp', [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]]
  ])('recognises %s by its magic bytes', (type, bytes) => {
    expect(sniffImageType(new Uint8Array(bytes))).toBe(type);
  });

  it('rejects everything else, whatever it claims to be', () => {
    expect(sniffImageType(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode('%PDF-1.7'))).toBeNull();
    expect(sniffImageType(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toBeNull();
    expect(sniffImageType(new Uint8Array([]))).toBeNull();
  });
});

describe('forwardProfileImage', () => {
  afterEach(() => vi.restoreAllMocks());
  const config = resolveProfileImageUploadConfig({
    PROFILE_IMAGE_UPLOAD_NSEC: NSEC,
    DEFAULT_BLOSSOM_SERVERS: 'https://b.example/'
  });

  it('PUTs the bytes to /media, signed by the app key for exactly this blob', async () => {
    const fetchImpl = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            url: 'https://b.example/ff.webp',
            sha256: 'ff',
            size: 9,
            type: 'image/webp'
          }),
          { status: 200 }
        )
    );
    const blob = await forwardProfileImage(PNG, 'image/png', config);
    expect(blob).toEqual({
      url: 'https://b.example/ff.webp',
      sha256: 'ff',
      size: 9,
      type: 'image/webp'
    });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://b.example/media');
    expect(init.method).toBe('PUT');
    expect(init.headers['Content-Type']).toBe('image/png');
    expect(init.body).toBe(PNG);

    const auth = JSON.parse(atob(init.headers.Authorization.slice('Nostr '.length)));
    expect(verifyEvent(auth)).toBe(true);
    expect(auth.pubkey).toBe(getPublicKey(SK));
    expect(auth.kind).toBe(24242);
    const tag = (n) => auth.tags.find((t) => t[0] === n)?.[1];
    expect(tag('t')).toBe('media');
    const digest = await crypto.subtle.digest('SHA-256', PNG);
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    expect(tag('x')).toBe(hex);
    expect(Number(tag('expiration'))).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it('throws with the upstream status when the Blossom server refuses', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response('', { status: 401, headers: { 'X-Reason': 'nope' } })
    );
    await expect(forwardProfileImage(PNG, 'image/png', config)).rejects.toMatchObject({
      status: 401
    });
  });
});
