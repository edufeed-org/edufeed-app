/**
 * Profile image upload on behalf of accounts the closed Blossom server does
 * not accept yet (see $lib/server/profile-image-upload.js).
 *
 * `POST` with the raw image bytes as body and a NIP-98 Authorization header
 * whose `payload` tag is the SHA-256 of those bytes → the Blossom blob
 * descriptor `{ url, sha256, size, type }`. 503 when the deployment has no
 * app key configured.
 */
import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { verifyNip98Header } from '$lib/server/nip98-verify.js';
import { createRateLimiter, tooManyRequests, clientKey } from '$lib/server/rate-limit.js';
import {
  resolveProfileImageUploadConfig,
  sniffImageType,
  forwardProfileImage,
  PROFILE_IMAGE_LIMITS
} from '$lib/server/profile-image-upload.js';

const HOUR_MS = 60 * 60 * 1000;
const pubkeyLimit = createRateLimiter({ max: PROFILE_IMAGE_LIMITS.perPubkey, windowMs: HOUR_MS });
const addressLimit = createRateLimiter({ max: PROFILE_IMAGE_LIMITS.perAddress, windowMs: HOUR_MS });

/** @param {number} status @param {string} error */
const fail = (status, error) => json({ error }, { status });

/** @type {import('@sveltejs/kit').RequestHandler} */
export async function POST(event) {
  const config = resolveProfileImageUploadConfig(env);
  if (!config.enabled) return fail(503, 'Profile image upload is not configured');

  const { request } = event;
  const address = clientKey(event);
  const addressWait = addressLimit(address);
  if (addressWait) return tooManyRequests(addressWait);

  if (Number(request.headers.get('content-length')) > config.maxBytes) {
    return fail(413, 'Image is too large');
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length === 0) return fail(400, 'Empty body');
  if (bytes.length > config.maxBytes) return fail(413, 'Image is too large');

  const pubkey = await verifyNip98Header(
    request.headers.get('authorization'),
    request.url,
    'POST',
    bytes
  );
  if (!pubkey) return fail(401, 'A NIP-98 signature over the image is required');

  const type = sniffImageType(bytes);
  if (!type) return fail(415, 'Only JPEG, PNG, GIF and WebP images are accepted');

  const pubkeyWait = pubkeyLimit(pubkey);
  if (pubkeyWait) return tooManyRequests(pubkeyWait);

  let blob;
  try {
    blob = await forwardProfileImage(bytes, type, config);
  } catch (err) {
    console.error('profile image upload failed:', err);
    return fail(502, 'The media server did not accept the image');
  }

  // The blob belongs to the app key on the Blossom server; this line is the
  // only link between it and the account that uploaded it.
  console.log(
    JSON.stringify({
      event: 'profile-image-upload',
      pubkey,
      sha256: blob.sha256,
      size: blob.size,
      address,
      at: new Date().toISOString()
    })
  );
  return json(blob);
}
