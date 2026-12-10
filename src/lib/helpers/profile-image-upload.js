/**
 * Upload a profile image (avatar, banner).
 *
 * The deployment's Blossom server is closed to eligible accounts. An eligible
 * account uploads directly with its own key, like every other file. Everyone
 * else — typically someone who just signed up — hands the image to the app
 * server, which stores it on the deployment's server under an app key
 * (`/api/blossom/profile-image`), so a new user's picture does not end up on a
 * third-party server. If that endpoint is off, refuses or is unreachable, the
 * image takes the ordinary path (public server) and the upload still succeeds.
 */
import { uploadWithFallback } from '$lib/helpers/blossom-upload.js';
import { createNIP98AuthHeader } from '$lib/helpers/nip98.js';
import { isBlossomEligible } from '$lib/stores/blossom-eligibility.svelte.js';
import { runtimeConfig } from '$lib/stores/config.svelte.js';

/**
 * @param {File | Blob} file
 * @param {{ signer: { signEvent: (template: any) => Promise<any> }, userPubkey: string }} opts
 * @returns {Promise<{ blob: any, serverUrl: string, fellBackFrom: string | null, reason: string | null }>}
 */
export async function uploadProfileImage(file, { signer, userPubkey }) {
  if (!runtimeConfig.blossom?.profileImageUpload || isBlossomEligible(userPubkey)) {
    return uploadWithFallback(file, { signer, userPubkey });
  }
  try {
    const url = new URL('/api/blossom/profile-image', location.origin).href;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const authorization = await createNIP98AuthHeader(url, 'POST', bytes, (draft) =>
      signer.signEvent(draft)
    );
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        Authorization: authorization
      },
      body: bytes
    });
    if (!res.ok) throw new Error(`profile image endpoint answered ${res.status}`);
    return {
      blob: await res.json(),
      serverUrl: runtimeConfig.defaultBlossomServers?.[0] ?? '',
      fellBackFrom: null,
      reason: null
    };
  } catch (err) {
    console.warn('Profile image upload through the app failed, using a public server:', err);
    return uploadWithFallback(file, { signer, userPubkey });
  }
}
