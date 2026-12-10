/**
 * NIP-98 HTTP Auth helper
 * Creates authorization headers for authenticated HTTP requests using Nostr events.
 */

/**
 * Compute SHA-256 hex digest of a string (as UTF-8) or of raw bytes.
 * @param {string | Uint8Array<ArrayBuffer>} body
 * @returns {Promise<string>}
 */
async function sha256Hex(body) {
  const data = typeof body === 'string' ? new TextEncoder().encode(body) : body;
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Create a NIP-98 HTTP Auth header.
 * @param {string} url - The request URL
 * @param {string} method - HTTP method (GET, POST, etc.)
 * @param {string|Uint8Array<ArrayBuffer>|null} body - Request body (for payload hash); bytes for binary uploads
 * @param {(draft: any) => Promise<any>} signer - Signs the event draft
 * @param {string[][]} [extraTags] - appended after u/method/payload (e.g. a call pass `code`)
 * @returns {Promise<string>} "Nostr <base64-encoded-signed-event>"
 */
export async function createNIP98AuthHeader(url, method, body, signer, extraTags = []) {
  /** @type {string[][]} */
  const tags = [
    ['u', url],
    ['method', method]
  ];

  if (body?.length) {
    const hash = await sha256Hex(body);
    tags.push(['payload', hash]);
  }

  tags.push(...extraTags);

  const draft = {
    kind: 27235,
    created_at: Math.floor(Date.now() / 1000),
    content: '',
    tags
  };

  const signed = await signer(draft);
  return 'Nostr ' + btoa(JSON.stringify(signed));
}
