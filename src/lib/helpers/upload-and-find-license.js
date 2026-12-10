/**
 * Upload a blob to Blossom and look up any existing kind 1063 license event
 * for its SHA-256 hash. Does NOT publish a license event — the LicenseModal
 * component owns that responsibility (requires user consent).
 */
import { uploadWithFallback } from '$lib/helpers/blossom-upload.js';
import { uploadProfileImage } from '$lib/helpers/profile-image-upload.js';
import { findExistingLicense } from '$lib/helpers/image-license.js';
import { reconcileBlobUrlScheme } from '$lib/helpers/blossom-trust.js';

/**
 * @typedef {Object} UploadAndFindOptions
 * @property {{ getPublicKey: () => Promise<string>, signEvent: (e: any) => Promise<any> }} signer
 * @property {boolean} [profileImage] - avatar/banner: accounts the deployment's Blossom
 *   server does not accept yet upload through the app server (profile-image-upload.js)
 */

/**
 * @typedef {Object} UploadAndFindResult
 * @property {string} url
 * @property {string} sha256
 * @property {number} size
 * @property {string} type
 * @property {any} existingLicense   // null when no existing license is found
 */

/**
 * @param {File | Blob} file
 * @param {UploadAndFindOptions} opts
 * @returns {Promise<UploadAndFindResult>}
 */
export async function uploadAndFindLicense(file, opts) {
  const { signer, profileImage = false } = opts;

  // Resolve the pubkey via getPublicKey() — applesauce signers (PrivateKeySigner,
  // PasswordSigner) don't expose a synchronous `.pubkey`, so reading it directly
  // would skip the user's kind 10063 blossom server and fall back to the default.
  const userPubkey = await signer.getPublicKey();
  const upload = profileImage ? uploadProfileImage : uploadWithFallback;
  const { blob, serverUrl } = await upload(file, { signer, userPubkey });

  const existing = await findExistingLicense(blob.sha256);

  return {
    url: reconcileBlobUrlScheme(blob.url, serverUrl),
    sha256: blob.sha256,
    size: blob.size ?? /** @type {any} */ (file).size ?? 0,
    type: blob.type || /** @type {any} */ (file).type || 'application/octet-stream',
    existingLicense: existing ?? null
  };
}
