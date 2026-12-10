// @ts-nocheck
/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { nip19 } from 'nostr-tools';

const APP_SK = generateSecretKey();
const USER_SK = generateSecretKey();
const URL_STR = 'http://localhost/api/blossom/profile-image';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const ENV = {
  PROFILE_IMAGE_UPLOAD_NSEC: nip19.nsecEncode(APP_SK),
  DEFAULT_BLOSSOM_SERVERS: 'https://b.example/'
};

/** @param {Record<string, string | undefined>} env */
async function loadRoute(env) {
  vi.resetModules();
  vi.doMock('$env/dynamic/private', () => ({ env }));
  return import('../profile-image/+server.js');
}

async function hex(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** @param {Uint8Array} body @param {{ sk?: Uint8Array, payload?: string }} [opts] */
async function authFor(body, { sk = USER_SK, payload } = {}) {
  const event = finalizeEvent(
    {
      kind: 27235,
      created_at: Math.floor(Date.now() / 1000),
      content: '',
      tags: [
        ['u', URL_STR],
        ['method', 'POST'],
        ['payload', payload ?? (await hex(body))]
      ]
    },
    sk
  );
  return 'Nostr ' + btoa(JSON.stringify(event));
}

/** @param {Uint8Array} body @param {string | null} auth @param {string} [ip] */
function call(handler, body, auth, ip = '1.2.3.4', length = String(body.length)) {
  const headers = { 'Content-Type': 'image/png' };
  if (length) headers['Content-Length'] = length;
  if (auth) headers.Authorization = auth;
  return handler({
    request: new Request(URL_STR, { method: 'POST', headers, body }),
    getClientAddress: () => ip
  });
}

describe('POST /api/blossom/profile-image', () => {
  let fetchSpy;
  let logSpy;
  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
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
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    logSpy.mockRestore();
  });

  it('503 when the deployment has no app key', async () => {
    const { POST } = await loadRoute({});
    expect((await call(POST, PNG, await authFor(PNG))).status).toBe(503);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('401 without a valid signature over this exact body', async () => {
    const { POST } = await loadRoute(ENV);
    expect((await call(POST, PNG, null)).status).toBe(401);
    expect((await call(POST, PNG, await authFor(PNG, { payload: 'f'.repeat(64) }))).status).toBe(
      401
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('415 for anything that is not a JPEG, PNG, GIF or WebP', async () => {
    const { POST } = await loadRoute(ENV);
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect((await call(POST, svg, await authFor(svg))).status).toBe(415);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('413 above the size cap', async () => {
    const { POST } = await loadRoute({ ...ENV, BLOSSOM_MAX_FILE_SIZE: '8' });
    expect((await call(POST, PNG, await authFor(PNG))).status).toBe(413);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('411 without a declared length, before the body is read', async () => {
    const { POST } = await loadRoute(ENV);
    expect((await call(POST, PNG, await authFor(PNG), '1.2.3.4', '')).status).toBe(411);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('uploads with the app key, returns the blob and logs who uploaded it', async () => {
    const logFile = join(mkdtempSync(join(tmpdir(), 'pi-')), 'uploads.jsonl');
    const { POST } = await loadRoute({ ...ENV, PROFILE_IMAGE_UPLOAD_LOG: logFile });
    const res = await call(POST, PNG, await authFor(PNG));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      url: 'https://b.example/ab.webp',
      sha256: 'ab',
      size: 5,
      type: 'image/webp'
    });
    expect(fetchSpy.mock.calls[0][0]).toBe('https://b.example/media');

    const line = JSON.parse(logSpy.mock.calls.at(-1)[0]);
    expect(line).toMatchObject({
      event: 'profile-image-upload',
      pubkey: getPublicKey(USER_SK),
      sha256: 'ab'
    });
    expect(JSON.parse(readFileSync(logFile, 'utf8'))).toEqual(line);
  });

  it('429 once the whole deployment has used up its daily uploads', async () => {
    vi.resetModules();
    vi.doMock('$env/dynamic/private', () => ({ env: ENV }));
    // the limiter reads the cap when the route module loads
    (await import('$lib/server/profile-image-upload.js')).PROFILE_IMAGE_LIMITS.perDay = 2;
    const { POST } = await import('../profile-image/+server.js');
    const fresh = async (i) =>
      call(POST, PNG, await authFor(PNG, { sk: generateSecretKey() }), `10.1.0.${i}`);
    expect((await fresh(1)).status).toBe(200);
    expect((await fresh(2)).status).toBe(200);
    expect((await fresh(3)).status).toBe(429);
  });

  it('429 once an account has used up its hourly uploads, whatever its address', async () => {
    const { POST } = await loadRoute(ENV);
    const { PROFILE_IMAGE_LIMITS: _limits } = await import('$lib/server/profile-image-upload.js');
    for (let i = 0; i < _limits.perPubkey; i++) {
      expect((await call(POST, PNG, await authFor(PNG), `10.0.0.${i}`)).status).toBe(200);
    }
    const res = await call(POST, PNG, await authFor(PNG), '10.9.9.9');
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBeTruthy();
    // another account is unaffected
    const other = generateSecretKey();
    expect((await call(POST, PNG, await authFor(PNG, { sk: other }), '10.9.9.8')).status).toBe(200);
  });

  it('502 when the Blossom server refuses the app key', async () => {
    fetchSpy.mockImplementation(async () => new Response('', { status: 401 }));
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { POST } = await loadRoute(ENV);
    expect((await call(POST, PNG, await authFor(PNG))).status).toBe(502);
    errSpy.mockRestore();
  });
});
