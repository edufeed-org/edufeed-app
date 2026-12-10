/**
 * Profile images for accounts the closed Blossom server does not accept yet.
 *
 * The deployment's Blossom server only takes uploads from eligible accounts
 * (see blossom-eligibility.js), so a new user's very first upload — their
 * profile picture — would land on a third-party server. Here the app server
 * vouches instead: it checks that the bytes are a raster image and forwards
 * them to the Blossom server's `/media` endpoint signed with a dedicated app
 * key that is on that server's allowlist. `/media` re-encodes the image
 * (blossom-server strips metadata and transcodes), so what is stored is never
 * the uploader's raw bytes.
 *
 * The blob is owned by the app key, not the user. The route logs one line per
 * upload (user pubkey, blob hash) so a reported image can be traced to an
 * account and a deletion request can be honoured. Identical images share one
 * blob: before deleting one on request, check the log for a second account
 * with the same hash.
 *
 *   PROFILE_IMAGE_UPLOAD_NSEC   app key (nsec); unset = feature off
 *   PROFILE_IMAGE_UPLOAD_LOG    file the upload log lines are appended to (on a volume)
 *   DEFAULT_BLOSSOM_SERVERS     first entry is the upload target
 *   BLOSSOM_MAX_FILE_SIZE       size cap, shared with direct uploads
 *
 * Lives in $lib/server because a `+server.js` may only export route handlers.
 */
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure';
import { nip19 } from 'nostr-tools';
import { bytesToHex } from '@noble/hashes/utils';
import { parseArray } from './env-parse.js';

/**
 * Uploads per hour (a profile has two images; ten leaves room for trying a
 * few) and per day for the whole deployment.
 */
export const PROFILE_IMAGE_LIMITS = { perPubkey: 10, perAddress: 30, perDay: 300 };

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const AUTH_TTL_S = 300;
const UPSTREAM_TIMEOUT_MS = 60_000;

/**
 * @typedef {{ enabled: false } | {
 *   enabled: true, secretKey: Uint8Array, pubkey: string, server: string, maxBytes: number
 * }} ProfileImageUploadConfig
 */

/**
 * @param {string | undefined} value
 * @returns {Uint8Array | null}
 */
function parseSecretKey(value) {
  try {
    const decoded = nip19.decode(value?.trim() ?? '');
    return decoded.type === 'nsec' ? decoded.data : null;
  } catch {
    return null;
  }
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {ProfileImageUploadConfig}
 */
export function resolveProfileImageUploadConfig(env) {
  const secretKey = parseSecretKey(env.PROFILE_IMAGE_UPLOAD_NSEC);
  const server = parseArray(env.DEFAULT_BLOSSOM_SERVERS)[0]?.replace(/\/+$/, '');
  if (!secretKey || !server) return { enabled: false };
  const max = Number.parseInt(env.BLOSSOM_MAX_FILE_SIZE ?? '', 10);
  return {
    enabled: true,
    secretKey,
    pubkey: getPublicKey(secretKey),
    server,
    maxBytes: Number.isFinite(max) && max > 0 ? max : DEFAULT_MAX_BYTES
  };
}

/**
 * The raster image type the bytes actually are, by magic number — the
 * Content-Type header is the uploader's claim, not evidence. SVG is left out
 * on purpose (it is a script container).
 * @param {Uint8Array<ArrayBuffer>} bytes
 * @returns {'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' | null}
 */
export function sniffImageType(bytes) {
  /** @param {number} offset @param {number[]} sig */
  const at = (offset, sig) =>
    bytes.length >= offset + sig.length && sig.every((b, i) => bytes[offset + i] === b);
  if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (at(0, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  return null;
}

/**
 * PUT the image to the Blossom server's `/media` as the app key.
 * @param {Uint8Array<ArrayBuffer>} bytes
 * @param {string} type
 * @param {Extract<ProfileImageUploadConfig, { enabled: true }>} config
 * @returns {Promise<{ url: string, sha256: string, size: number, type: string }>}
 */
export async function forwardProfileImage(bytes, type, config) {
  const sha256 = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  const now = Math.floor(Date.now() / 1000);
  const auth = finalizeEvent(
    {
      kind: 24242,
      created_at: now,
      content: 'Upload profile image',
      tags: [
        ['t', 'media'],
        ['x', sha256],
        ['expiration', String(now + AUTH_TTL_S)]
      ]
    },
    config.secretKey
  );
  const res = await fetch(`${config.server}/media`, {
    method: 'PUT',
    headers: { 'Content-Type': type, Authorization: 'Nostr ' + btoa(JSON.stringify(auth)) },
    body: bytes,
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
  });
  if (!res.ok) {
    const reason = res.headers.get('X-Reason') || res.statusText;
    throw Object.assign(new Error(`Blossom server refused the upload: ${res.status} ${reason}`), {
      status: res.status
    });
  }
  const blob = await res.json();
  return { url: blob.url, sha256: blob.sha256, size: blob.size, type: blob.type };
}
