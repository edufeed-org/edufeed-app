// src/lib/groups/roles.js
//
// NIP-29 role-token semantics — pure, no imports, so gating and tests can use
// it without dragging in paraglide (roleLabel in ./role-labels.js is the
// display half).
//
// NIP-29 has exactly one place to record a role: the group's kind 39001, the
// list the spec calls "admins" in a broad sense. So `publisher` — the role
// that grants nothing but the right to publish into a role-gated content
// section (docs/protocol/communikey-groups.md `access`) — lands in 39001 next to
// the actual moderators. Everything here exists to keep those apart: on the
// wire they share a list, in the UI and in permission checks they must not.
//
// The relay side of the same distinction is pyramid-edufeed's
// hasModerationRole (groups/state.go), which is what stops a publisher from
// issuing 9000/9001.

export const PUBLISHER_ROLE = 'publisher';

/**
 * Role tokens that carry moderation authority. `king` is relay-assigned by
 * groups.0xchat.com to a group's creator; `moderator` is pyramid's secondary
 * role. Custom community roles are never moderation roles.
 * @type {readonly string[]}
 */
export const MODERATION_ROLES = Object.freeze(['admin', 'king', 'moderator']);

/**
 * @param {string[] | undefined | null} roles
 * @returns {boolean}
 */
export function hasModerationRole(roles) {
  return (roles ?? []).some((role) => MODERATION_ROLES.includes(role?.toLowerCase?.()));
}

/**
 * @param {string[] | undefined | null} roles
 * @returns {boolean}
 */
export function isPublisher(roles) {
  return (roles ?? []).some((role) => role?.toLowerCase?.() === PUBLISHER_ROLE);
}

/**
 * A publisher who is NOT also a moderator — the group the members UI lists
 * under "Publisher" rather than under "Admins".
 * @param {string[] | undefined | null} roles
 * @returns {boolean}
 */
export function isPublisherOnly(roles) {
  return isPublisher(roles) && !hasModerationRole(roles);
}

/**
 * Pubkeys of the roster entries that actually moderate — the ONLY set any
 * admin fan-out (channel pre-join, roster reconcile) may run off. Passing raw
 * 39001 pubkeys instead put-users publisher-only members with the literal
 * 'admin' role on channels, which the pyramid relay honours as real
 * moderation rights (privilege escalation, issue 12e124f4).
 * @param {Array<{ pubkey: string, roles?: string[] }> | undefined | null} admins
 * @returns {string[]}
 */
export function moderationPubkeys(admins) {
  return (admins ?? []).filter((a) => hasModerationRole(a.roles)).map((a) => a.pubkey);
}

/**
 * Read-side twin of moderationPubkeys: does THIS pubkey hold a moderation
 * role on the roster? Every "is the active user an admin?" UI gate (channel
 * create/delete, members tools, settings panes, section overrides) must ask
 * this rather than bare 39001 membership — a publisher-only or custom-role
 * entry otherwise sees admin chrome the relay refuses to act on, and a
 * publisher-authored kind-30223 section override would be honoured
 * client-side (issue d3fb4d60).
 * @param {Array<{ pubkey: string, roles?: string[] }> | undefined | null} admins
 * @param {string | undefined | null} pubkey
 * @returns {boolean}
 */
export function isModerator(admins, pubkey) {
  if (!pubkey) return false;
  return (admins ?? []).some((a) => a.pubkey === pubkey && hasModerationRole(a.roles));
}

/**
 * Datalist suggestions for the assign-role dialog: every role already present
 * on the 39001 roster, then the two built-ins. Every GroupMembersModal call
 * site must derive its roleOptions through this — an omitted prop silently
 * hides the assign-role action.
 * @param {Array<{ pubkey: string, roles?: string[] }> | undefined | null} admins
 * @returns {string[]}
 */
export function roleOptionsFromAdmins(admins) {
  return [...new Set([...(admins ?? []).flatMap((a) => a.roles ?? []), 'admin', PUBLISHER_ROLE])];
}

/**
 * NEW role array with the publisher role present. A 9000 put-user replaces a
 * member's whole role set, so grants must be built from the current roles
 * rather than sent alone.
 * @param {string[] | undefined | null} roles
 * @returns {string[]}
 */
export function withPublisherRole(roles) {
  const current = [...(roles ?? [])];
  return isPublisher(current) ? current : [...current, PUBLISHER_ROLE];
}

/**
 * NEW role array with the publisher role removed, keeping every other role.
 * @param {string[] | undefined | null} roles
 * @returns {string[]}
 */
export function withoutPublisherRole(roles) {
  return (roles ?? []).filter((role) => role?.toLowerCase?.() !== PUBLISHER_ROLE);
}

/**
 * Is this roster row the community key's own seat? The community keypair
 * founds the root group and is listed on its 39001 as admin; the key holder
 * is what the members UI calls the owner. Admins the owner appointed could
 * demote that seat and lock the owner out of the join queue (issue
 * 058f1c41) — the relay only knows roles, not ownership.
 * @param {string | undefined | null} pubkey
 * @param {string | undefined | null} communityPubkey
 * @returns {boolean}
 */
export function isOwnerSeat(pubkey, communityPubkey) {
  return !!communityPubkey && !!pubkey && pubkey === communityPubkey;
}

/**
 * NEW role array that carries a moderation role: `admin` is appended when
 * none of MODERATION_ROLES is present.
 * @param {string[] | undefined | null} roles
 * @returns {string[]}
 */
export function withModerationRole(roles) {
  const current = [...(roles ?? [])];
  return hasModerationRole(current) ? current : [...current, 'admin'];
}

/**
 * The roles a put-user may send for a row: the owner seat always keeps a
 * moderation role, every other row gets exactly what was asked. Run every
 * put-user through this, whichever UI built it — demote, assign-role and the
 * publisher toggle on a bare-admin seat would all drop `admin` otherwise.
 * @param {string} pubkey
 * @param {string | undefined | null} communityPubkey
 * @param {string[]} roles
 * @returns {string[]}
 */
export function ownerSafeRoles(pubkey, communityPubkey, roles) {
  return isOwnerSeat(pubkey, communityPubkey) ? withModerationRole(roles) : roles;
}
