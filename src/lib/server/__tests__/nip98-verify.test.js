/** @vitest-environment node */
import { describe, it, expect, vi } from 'vitest';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { verifyNip98Header } from '../nip98-verify.js';

const sk = generateSecretKey();
const URL_STR = 'http://localhost/api/nip05';

/**
 * @param {{method?: string, url?: string, createdAt?: number, kind?: number, bodyString?: string, payloadOverride?: string}} [opts]
 */
async function buildAuthHeader({
  method = 'GET',
  url = URL_STR,
  createdAt = Math.floor(Date.now() / 1000),
  kind = 27235,
  bodyString,
  payloadOverride
} = {}) {
  const tags = [
    ['u', url],
    ['method', method]
  ];
  if (bodyString !== undefined || payloadOverride !== undefined) {
    let hex = payloadOverride;
    if (hex === undefined) {
      const data = new TextEncoder().encode(bodyString);
      const hashBuf = await crypto.subtle.digest('SHA-256', data);
      hex = Array.from(new Uint8Array(hashBuf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    tags.push(['payload', hex]);
  }
  const event = finalizeEvent({ kind, created_at: createdAt, tags, content: '' }, sk);
  return 'Nostr ' + btoa(JSON.stringify(event));
}

/**
 * A 27235 event with arbitrary (malformed) tags. nostr-tools refuses to sign
 * those, so id/sig come from a well-formed sibling: the verifier must reject
 * it (401) without throwing (500).
 * @param {any[]} tags
 */
function signedWithTags(tags) {
  const created_at = Math.floor(Date.now() / 1000);
  const good = finalizeEvent({ kind: 27235, created_at, tags: [], content: '' }, sk);
  return 'Nostr ' + btoa(JSON.stringify({ ...good, tags }));
}

describe('verifyNip98Header', () => {
  it.each([
    ['a non-array tag', ['oops', ['u', URL_STR], ['method', 'GET']]],
    [
      'a numeric method value',
      [
        ['u', URL_STR],
        ['method', 1]
      ]
    ],
    [
      'a numeric u value',
      [
        ['u', 1],
        ['method', 'GET']
      ]
    ],
    ['a null tag', [null, ['u', URL_STR], ['method', 'GET']]]
  ])('returns null (no throw) for %s', async (_label, tags) => {
    expect(await verifyNip98Header(signedWithTags(tags), URL_STR, 'GET')).toBeNull();
  });

  it('returns null (no throw) for a numeric payload value', async () => {
    const auth = signedWithTags([
      ['u', URL_STR],
      ['method', 'POST'],
      ['payload', 1]
    ]);
    expect(await verifyNip98Header(auth, URL_STR, 'POST', '{"a":1}')).toBeNull();
  });

  it('returns the signer pubkey for a valid GET request', async () => {
    const auth = await buildAuthHeader({ method: 'GET' });
    const pubkey = await verifyNip98Header(auth, URL_STR, 'GET');
    expect(pubkey).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns null when the u tag does not match the request URL', async () => {
    const auth = await buildAuthHeader({ url: 'http://localhost/api/other' });
    expect(await verifyNip98Header(auth, URL_STR, 'GET')).toBeNull();
  });

  it('returns null when the method tag does not match', async () => {
    const auth = await buildAuthHeader({ method: 'POST' });
    expect(await verifyNip98Header(auth, URL_STR, 'GET')).toBeNull();
  });

  it('returns null when the event is stale (61s old)', async () => {
    const auth = await buildAuthHeader({ createdAt: Math.floor(Date.now() / 1000) - 61 });
    expect(await verifyNip98Header(auth, URL_STR, 'GET')).toBeNull();
  });

  it('returns null when the event kind is not 27235', async () => {
    const auth = await buildAuthHeader({ kind: 1 });
    expect(await verifyNip98Header(auth, URL_STR, 'GET')).toBeNull();
  });

  it('returns null when a body is present but no payload tag was signed', async () => {
    const auth = await buildAuthHeader({ method: 'POST' });
    expect(await verifyNip98Header(auth, URL_STR, 'POST', '{"a":1}')).toBeNull();
  });

  it('returns the pubkey when the payload tag matches the raw body hash', async () => {
    const bodyString = '{"a":1}';
    const auth = await buildAuthHeader({ method: 'POST', bodyString });
    const pubkey = await verifyNip98Header(auth, URL_STR, 'POST', bodyString);
    expect(pubkey).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns null when the payload tag does not match the raw body hash', async () => {
    const auth = await buildAuthHeader({ method: 'POST', payloadOverride: 'f'.repeat(64) });
    expect(await verifyNip98Header(auth, URL_STR, 'POST', '{"a":1}')).toBeNull();
  });

  it('returns null when the Authorization header does not start with "Nostr "', async () => {
    expect(await verifyNip98Header('Bearer xyz', URL_STR, 'GET')).toBeNull();
  });

  it('returns null when the header is missing', async () => {
    expect(await verifyNip98Header(null, URL_STR, 'GET')).toBeNull();
  });

  it('returns null (does not throw) when tags is not an array', async () => {
    // Reach the tag lookups even with a non-array `tags`: stub the signature check.
    vi.resetModules();
    vi.doMock('nostr-tools/pure', async (orig) => ({
      .../** @type {object} */ (await orig()),
      verifyEvent: () => true
    }));
    try {
      const { verifyNip98Header: verify } = await import('../nip98-verify.js');
      const event = { kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: 'x' };
      const auth = 'Nostr ' + btoa(JSON.stringify(event));
      expect(await verify(auth, URL_STR, 'GET')).toBeNull();
    } finally {
      vi.doUnmock('nostr-tools/pure');
    }
  });

  it('hashes a binary body as bytes (image uploads)', async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x80]);
    const d = await crypto.subtle.digest('SHA-256', bytes);
    const hex = Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
    const header = await buildAuthHeader({ method: 'POST', payloadOverride: hex });
    expect(await verifyNip98Header(header, URL_STR, 'POST', bytes)).toBeTruthy();
    const other = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x81]);
    expect(await verifyNip98Header(header, URL_STR, 'POST', other)).toBeNull();
  });
});
