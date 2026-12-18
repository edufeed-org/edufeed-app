// NIP-29 group-management templates (kinds 9000-9008). Pure builders in the
// lane's house style (see groups.js); tag shapes mirror applesauce-common's
// operations/group.js so events are wire-identical to factory output. The one
// deliberate difference: edit-metadata emits BOTH marker sides explicitly
// (public|private, open|closed) so flipping a flag always overwrites state.
import {
  PUT_USER_KIND,
  REMOVE_USER_KIND,
  EDIT_METADATA_KIND,
  CREATE_GROUP_KIND,
  DELETE_GROUP_KIND,
  DELETE_EVENT_KIND,
  GROUP_METADATA_KIND,
  GROUP_ADMINS_KIND
} from 'applesauce-common/helpers/groups';
import { UPDATE_PIN_LIST_KIND } from './pins.js';
import { firstValueFrom } from 'rxjs';
import { defaultIfEmpty } from 'rxjs/operators';
import { authenticateOnce } from './relay-auth.js';

const now = () => Math.floor(Date.now() / 1000);
/** @param {number} kind @param {string[][]} tags */
const template = (kind, tags) => ({ kind, content: '', created_at: now(), tags });

/**
 * @typedef {{
 *   name?: string, about?: string, picture?: string,
 *   isPublic: boolean, isOpen: boolean, isHidden?: boolean, livekit?: boolean,
 *   parent?: string, ephemeral?: string, ephemeralStandalone?: boolean, until?: number | null, clearUntil?: boolean
 * }} GroupMetadataInput
 */

/**
 * The metadata tag block shared by create (9007) and edit (9002): fields only
 * when non-empty after trim, then BOTH marker sides so a flip always
 * overwrites.
 * @param {GroupMetadataInput} meta
 * @returns {string[][]}
 */
function metadataTags(meta) {
  /** @type {string[][]} */
  const tags = [];
  for (const key of /** @type {const} */ (['name', 'about', 'picture'])) {
    const value = meta[key]?.trim();
    if (value) tags.push([key, value]);
  }
  tags.push([meta.isPublic ? 'public' : 'private']);
  tags.push([meta.isOpen ? 'open' : 'closed']);
  // Unlisted room. Unlike the marker pairs above, `hidden` has NO negation
  // tag in NIP-29 — the pyramid fork reads absence as "keep current", so
  // only ever emit it, never a counterpart.
  if (meta.isHidden) tags.push(['hidden']);
  // NIP-29 AV space: a bare `livekit` tag marks a group whose relay mints
  // LiveKit tokens for it (see groups/livekit.js). Like `hidden` it has no
  // negation tag — but unlike `hidden`, pyramid does NOT keep it on a 9002
  // that omits it (nip29.EditMetadata.Apply overwrites the flag), so every
  // edit must restate the CURRENT value; absence is how it is switched off.
  if (meta.livekit) tags.push(['livekit']);
  // "Open" always means open to READ. Without `restricted`, NIP-29 lets the
  // whole network WRITE into the group — design round 4 (buzz thread):
  // "restricted bleibt in allen drei Stufen gesetzt".
  tags.push(['restricted']);
  // NIP-29 Subgroups: declares the community's root group as this channel's
  // parent so a relay-side patch can auto-admit root-group members. Only
  // meaningful when both groups live on the same relay (the tag is
  // relay-scoped) — callers are responsible for that check.
  if (meta.parent) tags.push(['parent', meta.parent]);
  // NIP-29 extension "ephemeral groups" (docs/protocol/nip29-ephemeral-groups.md):
  // a short-lived child of `ephemeral` (the parent group id) whose end of
  // life the RELAY owns — deleted when its LiveKit room finishes, never
  // starts, passes `until` (+ 5 min grace) or loses its parent. The relay
  // refuses any later edit that adds, removes or changes `ephemeral`, so
  // every 9002 restates it verbatim; `until` may be edited by whoever may
  // moderate the group. A relay without the extension simply drops both.
  if (meta.ephemeral) tags.push(['ephemeral', meta.ephemeral]);
  // Without a parent: a bare tag, on the 9007 (a quick call's room, quick-call.js).
  else if (meta.ephemeralStandalone) tags.push(['ephemeral']);
  if (typeof meta.until === 'number' && Number.isFinite(meta.until)) {
    tags.push(['until', String(Math.floor(meta.until))]);
  } else if (meta.clearUntil) {
    // The extension's way to take a deadline away again: pyramid restates
    // a stored `until` on every 39000, so an edit that merely omits the
    // tag keeps it — only the empty value clears it.
    tags.push(['until', '']);
  }
  return tags;
}

/**
 * The 9007 carries the metadata inline: name-validating relays (buzz 0.2.0:
 * "invalid: channel name is required") reject a bare ["h", id] create, and
 * relays that read metadata only from 9002 ignore the extra tags (khatru,
 * measured on groups.0xchat.com).
 * @param {string} groupId
 * @param {GroupMetadataInput} [meta]
 */
export function buildCreateGroupTemplate(groupId, meta) {
  return template(CREATE_GROUP_KIND, [['h', groupId], ...(meta ? metadataTags(meta) : [])]);
}

// What metadataTags() decides itself; every other tag of a group's kind 39000
// (banner, supported_kinds, child, whatever another client set) is restated.
const OWNED_METADATA_TAGS = new Set([
  'd',
  'name',
  'about',
  'picture',
  'private',
  'public',
  'closed',
  'open',
  'hidden',
  'livekit',
  'restricted',
  'parent',
  'ephemeral',
  'until'
]);

/**
 * NIP-29: a 9002 is the group's FULL metadata, what it leaves out is gone.
 * Pass the group's current kind 39000 tags as `currentTags` so the fields
 * this app has no control for survive the edit.
 * @param {string} groupId
 * @param {GroupMetadataInput} meta
 * @param {string[][]} [currentTags]
 */
export function buildEditGroupMetadataTemplate(groupId, meta, currentTags = []) {
  const carried = currentTags.filter((t) => !OWNED_METADATA_TAGS.has(t[0]));
  return template(EDIT_METADATA_KIND, [['h', groupId], ...metadataTags(meta), ...carried]);
}

/** @param {string} groupId @param {string} pubkey @param {string[]} [roles] */
export function buildPutUserTemplate(groupId, pubkey, roles = []) {
  const p = roles.length > 0 ? ['p', pubkey, ...roles] : ['p', pubkey];
  return template(PUT_USER_KIND, [['h', groupId], p]);
}

/** @param {string} groupId @param {string} pubkey */
export function buildRemoveUserTemplate(groupId, pubkey) {
  return template(REMOVE_USER_KIND, [
    ['h', groupId],
    ['p', pubkey]
  ]);
}

/** @param {string} groupId */
export function buildDeleteGroupTemplate(groupId) {
  return template(DELETE_GROUP_KIND, [['h', groupId]]);
}

/**
 * NIP-29 delete-event (9005): an admin removes someone else's event from the
 * group. The relay drops it from its store; clients drop it from view.
 * Several ids make one event (the relay deletes every `e` tag).
 * @param {string} groupId @param {string | string[]} eventIds
 */
export function buildDeleteEventTemplate(groupId, eventIds) {
  return template(DELETE_EVENT_KIND, [['h', groupId], ...[eventIds].flat().map((id) => ['e', id])]);
}

/**
 * NIP-29 update-pin-list (9010): a moderator replaces the group's pin list
 * WHOLE — pinning, unpinning, reordering and clearing are all "publish the
 * new list"; zero entries clears it. The relay regenerates kind 39005 from
 * it (see pins.js for the relays that don't). Entries are message ids (`e`)
 * or `{type, value}` refs from pins.js, so an addressable pin (`a`) another
 * client set is carried on in its place.
 * @param {string} groupId
 * @param {(string | import('./pins.js').PinRef)[]} pinned the full list, in display order
 */
export function buildUpdatePinListTemplate(groupId, pinned) {
  return template(UPDATE_PIN_LIST_KIND, [
    ['h', groupId],
    ...pinned.map((entry) => (typeof entry === 'string' ? ['e', entry] : [entry.type, entry.value]))
  ]);
}

/**
 * A lowercase v4 UUID. Buzz (its relay, desktop and buzz-acp agents) only
 * addresses channels by UUID, so groups created with the old 16-hex ids stay
 * invisible to Buzz clients forever — the id is baked into every signed `h`
 * tag. Built from getRandomValues rather than crypto.randomUUID(), which is
 * missing outside secure contexts (dev server over a LAN IP).
 */
export function generateGroupId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * 12 chars from unambiguous alphabet (no 0/O/1/l/i/I/L/o) for invite codes.
 * @returns {string}
 */
export function generateInviteCode() {
  // Unambiguous alphabet: excludes 0/O/1/l/i/I/L/o (commonly confused).
  // Modulo bias is accepted at 12 chars / 54-char alphabet.
  const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/** @param {string} groupId @param {string} code */
export function buildCreateInviteTemplate(groupId, code) {
  return template(9009, [
    ['h', groupId],
    ['code', code]
  ]);
}

/**
 * Publish while answering any NIP-42 challenge the relay presents mid-flight.
 * Some relays (groups.0xchat.com, measured 2026-08-14) challenge on connect
 * and silently HOLD every OK until the client authenticates — no auth-required
 * NAK ever arrives. Answering the challenge makes the relay release the held
 * OK for the event we already sent, so the pending publish resolves by itself.
 * @param {any} relayConn
 * @param {any} signed
 * @param {any} signer
 */
async function publishAnsweringChallenge(relayConn, signed, signer) {
  const sub = relayConn.challenge$?.subscribe?.((/** @type {string | null} */ challenge) => {
    if (challenge && !relayConn.authenticated) void authenticateOnce(relayConn, signer);
  });
  try {
    return await relayConn.publish(signed);
  } finally {
    sub?.unsubscribe?.();
  }
}

/**
 * True when a group-relay rejection means the account isn't on the pyramid's
 * create-group whitelist (groups.edufeed.org: "restricted: only members of
 * this relay can create a group"). Kept distinct from other `restricted:`
 * reasons so the UI can show a friendly ask-the-operator message instead of
 * the raw relay text.
 * @param {unknown} error
 * @returns {boolean}
 */
export function isRelayMembershipRequired(error) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /only members of this relay can create a group/i.test(message);
}

/**
 * Sign as `user` and publish to the group relay ONLY. One NIP-42 retry when
 * the relay answers auth-required — or answers nothing at all (applesauce
 * reports the withheld OK as a `Timeout` NAK after 10s). One re-sign+retry
 * when the relay answers "too old" — the pyramid rejects moderation actions
 * (9000-9009) whose created_at is more than 60s in the past, which a slow
 * NIP-46 bunker approval can trip since created_at is stamped at template
 * build time, before the user approves. Every other rejection throws with
 * the relay's reason so the UI can show it.
 * @param {any} relayConn a pool.relay(url) connection
 * @param {any} template
 * @param {{pubkey: string, signer: any}} user
 */
export async function publishToGroupRelay(relayConn, template, user) {
  let signed = await user.signer.signEvent({ ...template, pubkey: user.pubkey });
  let response = await publishAnsweringChallenge(relayConn, signed, user.signer);
  if (response?.ok === false) {
    const reason = String(response.message ?? '');
    if (reason.startsWith('auth-required') || reason === 'Timeout') {
      const auth = await authenticateOnce(relayConn, user.signer);
      if (auth.ok) response = await relayConn.publish(signed);
    } else if (/too old/i.test(reason)) {
      signed = await user.signer.signEvent({ ...template, created_at: now(), pubkey: user.pubkey });
      response = await publishAnsweringChallenge(relayConn, signed, user.signer);
    }
  }
  if (response && response.ok === false) {
    throw new Error(response.message || 'relay rejected the event');
  }
  return signed;
}

/** First kind-39000 for this id from the relay, or null. @param {any} relayConn @param {string} groupId */
export function confirmGroupMetadata(relayConn, groupId) {
  return firstValueFrom(
    relayConn
      .request({ kinds: [GROUP_METADATA_KIND], '#d': [groupId] }, { timeout: 10000 })
      .pipe(defaultIfEmpty(null))
  );
}

/** First kind-39001 (admins) for this id from the relay, or null. @param {any} relayConn @param {string} groupId */
export function confirmGroupAdmins(relayConn, groupId) {
  return firstValueFrom(
    relayConn
      .request({ kinds: [GROUP_ADMINS_KIND], '#d': [groupId] }, { timeout: 8000 })
      .pipe(defaultIfEmpty(null))
  );
}

/**
 * 9007 create → 9002 metadata → confirm the relay's 39000. Metadata rides the
 * 9002 (relays are not required to honour it on the 9007 itself). A group
 * created but not confirmed is recoverable via attach-existing.
 * @param {{relayConn: any, id: string, metadata: any, user: {pubkey: string, signer: any}}} args
 */
export async function createGroupOnRelay({ relayConn, id, metadata, user }) {
  await publishToGroupRelay(relayConn, buildCreateGroupTemplate(id, metadata), user);
  await publishToGroupRelay(relayConn, buildEditGroupMetadataTemplate(id, metadata), user);
  // Give the relay a beat to materialise its addressables before we ask.
  await new Promise((resolve) => setTimeout(resolve, 500));
  const confirmed = await confirmGroupMetadata(relayConn, id);
  if (!confirmed) throw new Error('group not confirmed by relay');
  return confirmed;
}
