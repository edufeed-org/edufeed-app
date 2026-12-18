// NIP-29 live audio/video (AV) transport — the client half of the spec's
// "Live audio/video (AV) spaces" section, as implemented by pyramid:
//
//   - a group supports AV when its kind-39000 carries a bare `livekit` tag;
//   - the relay advertises AV support with HTTP 204 on
//     `<origin>/.well-known/nip29/livekit`;
//   - a LiveKit JWT is minted at `<origin>/.well-known/nip29/livekit/<group-id>`
//     for a NIP-98 (kind 27235) GET whose `u` tag equals that exact URL; the
//     JSON answer is `{server_url, participant_token}` (LiveKit's standard
//     TokenSourceResponse shape);
//   - the JWT identity starts with the user's 64-hex pubkey followed by a
//     random suffix (one user may sit in the room several times), so a
//     participant's pubkey is `identity.slice(0, 64)`.
//
// Presence (kind 39004) lives in call-presence.js; this module is plain (no
// runes) so it can be called from click handlers and tested in node.
import { normalizeURL } from 'applesauce-core/helpers/url';
import { createNIP98AuthHeader } from '$lib/helpers/nip98.js';
import { rejectAfter } from '$lib/helpers/signer-wait.js';

const PROBE_TIMEOUT_MS = 5000;
const TOKEN_TIMEOUT_MS = 10000;
// The NIP-98 event is stamped before it is signed and the relay refuses a
// stale one, so waiting on a bunker past about a minute cannot succeed
// anyway — give up sooner than the account's 90s bound and say why
// (SignerTimeoutError → callErrorMessage).
const CALL_SIGN_TIMEOUT_MS = 45_000;

/**
 * The http(s) ORIGIN a group relay's `.well-known` endpoints hang off. A
 * community pointer relay carries a `/c/<rootId>` path
 * (community-endpoint.js); the spec's paths are relay-wide, so only the
 * origin survives. Null for anything that is not a ws(s) URL.
 * @param {string} relayUrl
 * @returns {string | null}
 */
export function relayHttpOrigin(relayUrl) {
  if (typeof relayUrl !== 'string' || !relayUrl.trim()) return null;
  let parsed;
  try {
    parsed = new URL(normalizeURL(relayUrl));
  } catch {
    return null;
  }
  const scheme = parsed.protocol === 'wss:' ? 'https:' : parsed.protocol === 'ws:' ? 'http:' : null;
  if (!scheme) return null;
  return `${scheme}//${parsed.host}`;
}

/** @param {string} relayUrl */
export function livekitProbeUrl(relayUrl) {
  const origin = relayHttpOrigin(relayUrl);
  return origin ? `${origin}/.well-known/nip29/livekit` : null;
}

/** @param {string} relayUrl @param {string} groupId */
export function livekitTokenUrl(relayUrl, groupId) {
  const base = livekitProbeUrl(relayUrl);
  return base ? `${base}/${encodeURIComponent(groupId)}` : null;
}

/**
 * The host moderation endpoint (edufeed extension, see
 * docs/protocol/nip29-call-passes.md § "Host and co-host").
 * @param {string} relayUrl @param {string} groupId
 */
export function livekitModerateUrl(relayUrl, groupId) {
  const base = livekitTokenUrl(relayUrl, groupId);
  return base ? `${base}/moderate` : null;
}

/**
 * Bare `livekit` tag on the RAW kind-39000 — same rule the settings sheet
 * uses for `hidden`/`private`/`closed` (applesauce's parsed metadata does
 * not surface it).
 * @param {{kind?: unknown, tags?: unknown} | null | undefined} metadataEvent
 */
export function hasLivekitTag(metadataEvent) {
  const tags = metadataEvent?.tags;
  return Array.isArray(tags) && tags.some((t) => Array.isArray(t) && t[0] === 'livekit');
}

/**
 * A LiveKit participant identity → the Nostr pubkey it was minted for, or
 * null when the identity does not start with 64 hex chars.
 * @param {unknown} identity
 * @returns {string | null}
 */
export function identityToPubkey(identity) {
  if (typeof identity !== 'string') return null;
  const head = identity.slice(0, 64);
  return /^[0-9a-f]{64}$/i.test(head) ? head.toLowerCase() : null;
}

/**
 * The participant identity a LiveKit access token was minted for: its JWT
 * `sub` claim (`<pubkey>:<suffix>` on a NIP-29 relay). Null for anything
 * that is not a JWT with a string `sub`. Read client-side only — the token
 * is not verified here, LiveKit does that; a guest about to move into a
 * breakout room announces this identity to the host seat before it leaves
 * the main room (groups/breakout.svelte.js).
 * @param {unknown} jwt
 * @returns {string | null}
 */
export function tokenIdentity(jwt) {
  if (typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = JSON.parse(atob(padded));
    return typeof json?.sub === 'string' && json.sub ? json.sub : null;
  } catch {
    return null;
  }
}

/**
 * A seat that joined through a call pass: the relay mints those tokens with
 * participant metadata `{"guest":true,"pass":"<id>"}`.
 * @param {{metadata?: string} | null | undefined} participant
 */
export function isGuestParticipant(participant) {
  return participantMetadata(participant)?.guest === true;
}

/**
 * The relay writes a member seat's call role into its participant metadata
 * (`{"host":true}` / `{"cohost":true}`, `{}` once revoked) — at mint time
 * and, when roles change mid-call, through RoomService.UpdateParticipant
 * (ParticipantMetadataChanged on the client). A guest seat never carries
 * one.
 * @param {{metadata?: string} | null | undefined} participant
 */
export function isHostParticipant(participant) {
  return participantMetadata(participant)?.host === true;
}

/** @param {{metadata?: string} | null | undefined} participant */
export function isCohostParticipant(participant) {
  const md = participantMetadata(participant);
  return md?.cohost === true && md?.host !== true;
}

/** @typedef {'host' | 'cohost'} CallRole */

/**
 * @param {{metadata?: string} | null | undefined} participant
 * @returns {CallRole | null}
 */
export function participantCallRole(participant) {
  if (isHostParticipant(participant)) return 'host';
  if (isCohostParticipant(participant)) return 'cohost';
  return null;
}

/**
 * @param {{metadata?: string} | null | undefined} participant
 * @returns {any}
 */
function participantMetadata(participant) {
  const raw = participant?.metadata;
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** @type {Map<string, Promise<boolean>>} */
const probeCache = new Map();

/** Test seam. */
export function __resetAvProbeCache() {
  probeCache.clear();
}

/**
 * Does this relay mint LiveKit tokens? True only on a 204. A negative answer
 * is NOT cached (same rule as relay-self.js: a relay mid-outage or not yet
 * configured must get a fresh chance on the next form open); in-flight
 * probes for one origin share a promise.
 * @param {string} relayUrl
 * @returns {Promise<boolean>}
 */
export function probeRelayAvSupport(relayUrl) {
  const url = livekitProbeUrl(relayUrl);
  if (!url) return Promise.resolve(false);
  const hit = probeCache.get(url);
  if (hit) return hit;

  const promise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    try {
      const response = await fetch(url, { method: 'GET', signal: controller.signal });
      return response.status === 204;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  })().then((supported) => {
    if (!supported) probeCache.delete(url);
    return supported;
  });

  probeCache.set(url, promise);
  return promise;
}

/** @typedef {'unauthorized' | 'forbidden' | 'not-enabled' | 'pass' | 'removed' | 'gone' | 'server' | 'network'} GroupCallTokenReason */

export class GroupCallTokenError extends Error {
  /**
   * @param {GroupCallTokenReason} reason
   * @param {string} message
   * @param {number} [status]
   */
  constructor(reason, message, status) {
    super(message);
    this.name = 'GroupCallTokenError';
    this.reason = reason;
    this.status = status;
  }
}

/**
 * Ask the group relay for a LiveKit token. `user` is the same `{pubkey,
 * signer}` shape publishToGroupRelay takes. The NIP-98 event is signed
 * against the token URL itself (the relay compares its `u` tag to
 * `<scheme><domain>/.well-known/nip29/livekit/<id>` byte for byte).
 *
 * `opts.code`: a call pass code (call-passes.js). It rides in the SIGNED
 * NIP-98 event as `["code", …]` — the relay checks `u` against the path
 * only, and a signed tag cannot be swapped.
 * @param {string} relayUrl
 * @param {string} groupId
 * @param {{pubkey: string, signer: {signEvent: (draft: any) => Promise<any>}}} user
 * @param {{code?: string}} [opts]
 * @returns {Promise<{serverUrl: string, participantToken: string}>}
 */
export async function requestGroupCallToken(relayUrl, groupId, user, opts = {}) {
  const url = livekitTokenUrl(relayUrl, groupId);
  if (!url) throw new GroupCallTokenError('network', `not a relay url: ${relayUrl}`);

  const authorization = await createNIP98AuthHeader(
    url,
    'GET',
    null,
    (draft) =>
      rejectAfter(
        Promise.resolve(user.signer.signEvent({ ...draft, pubkey: user.pubkey })),
        CALL_SIGN_TIMEOUT_MS,
        'Signing the call request'
      ),
    opts.code ? [['code', opts.code]] : []
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
  /** @type {Response} */
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Authorization: authorization },
      signal: controller.signal
    });
  } catch (err) {
    clearTimeout(timer);
    throw new GroupCallTokenError('network', err instanceof Error ? err.message : String(err));
  }
  clearTimeout(timer);

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    const message = body.trim() || `relay answered ${response.status}`;
    /** @type {GroupCallTokenReason} */
    let reason = 'server';
    if (response.status === 401) reason = 'unauthorized';
    // pyramid answers 404 for a group it does not have — a breakout room it
    // deleted meanwhile, a channel that is gone.
    else if (response.status === 404) reason = 'gone';
    else if (response.status === 403)
      reason = /not enabled/i.test(body)
        ? 'not-enabled'
        : // pyramid (groups/livekit.go): "call pass blocked: you were
          // removed" — removed from this call (revoked link / kicked), not a
          // bad pass or a missing membership. Checked before the generic
          // "call pass" prefix, which it also carries.
          /you were removed/i.test(body)
          ? 'removed'
          : /^call pass/i.test(body.trim())
            ? 'pass'
            : 'forbidden';
    throw new GroupCallTokenError(reason, message, response.status);
  }

  /** @type {any} */
  let json;
  try {
    json = await response.json();
  } catch {
    throw new GroupCallTokenError('server', 'relay answered with invalid JSON', response.status);
  }
  const serverUrl = json?.server_url;
  const participantToken = json?.participant_token;
  if (
    typeof serverUrl !== 'string' ||
    !serverUrl ||
    typeof participantToken !== 'string' ||
    !participantToken
  ) {
    throw new GroupCallTokenError(
      'server',
      'relay answered without server_url/participant_token',
      response.status
    );
  }
  return { serverUrl, participantToken };
}

/** @typedef {'mute' | 'stop-video' | 'stop-screen' | 'remove' | 'make-cohost' | 'revoke-cohost'} CallModerationAction */

/** The actions the moderation endpoint knows, in the order the menu shows them. */
export const CALL_MODERATION_ACTIONS = /** @type {const} */ ([
  'mute',
  'stop-video',
  'stop-screen',
  'remove',
  'make-cohost',
  'revoke-cohost'
]);

export class GroupCallModerationError extends Error {
  /**
   * @param {string} message the relay's reason (403/404 body) or a transport message
   * @param {number} [status]
   */
  constructor(message, status) {
    super(message);
    this.name = 'GroupCallModerationError';
    this.status = status;
  }
}

/**
 * Ask the group relay to moderate a seat of the channel's call: POST
 * `<origin>/.well-known/nip29/livekit/<group-id>/moderate` with a NIP-98
 * header bound to that URL, the method and the SHA-256 of the JSON body
 * `{action, identity}`. The relay checks the caller's call role (host,
 * co-host, or group moderator as a fallback) and drives LiveKit with its own
 * admin token — participant tokens never carry roomAdmin.
 * @param {{id: string, relay: string}} pointer
 * @param {{pubkey: string, signer: {signEvent: (draft: any) => Promise<any>}}} user
 * @param {{action: CallModerationAction, identity: string}} request
 * @returns {Promise<void>}
 */
export async function moderateCall(pointer, user, { action, identity }) {
  const url = livekitModerateUrl(pointer.relay, pointer.id);
  if (!url) throw new GroupCallModerationError(`not a relay url: ${pointer.relay}`);
  const body = JSON.stringify({ action, identity });

  const authorization = await createNIP98AuthHeader(url, 'POST', body, (draft) =>
    rejectAfter(
      Promise.resolve(user.signer.signEvent({ ...draft, pubkey: user.pubkey })),
      CALL_SIGN_TIMEOUT_MS,
      'Signing the moderation request'
    )
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
  /** @type {Response} */
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body,
      signal: controller.signal
    });
  } catch (err) {
    clearTimeout(timer);
    throw new GroupCallModerationError(err instanceof Error ? err.message : String(err));
  }
  clearTimeout(timer);

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new GroupCallModerationError(
      text.trim() || `relay answered ${response.status}`,
      response.status
    );
  }
}
