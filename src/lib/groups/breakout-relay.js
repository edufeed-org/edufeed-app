// Breakout rooms — the relay round-trips (no Svelte). Every call goes to the
// channel's group relay only, through publishToGroupRelay (NIP-42 answered
// in flight, "too old" re-stamped once). The orchestration — who gets which
// room, following rosters, the deadline — lives in breakout.svelte.js.
import { firstValueFrom, defaultIfEmpty, toArray } from 'rxjs';
import { GROUP_METADATA_KIND } from 'applesauce-common/helpers/groups';
import {
  buildCreateGroupTemplate,
  buildEditGroupMetadataTemplate,
  buildPutUserTemplate,
  buildRemoveUserTemplate,
  buildDeleteGroupTemplate,
  publishToGroupRelay,
  confirmGroupMetadata
} from './group-management.js';
import { buildJoinRequestTemplate, buildLeaveRequestTemplate } from './groups.js';
import { breakoutRoomMetadata, isParentRoleRejection } from './breakout.js';

/**
 * Whether a 9002 was refused because the relay does not let this account
 * touch `ephemeral` — e.g. a room created by a v1 client on a relay that has
 * the extension (no stored `ephemeral`, so restating it would ADD it).
 * @param {unknown} error
 */
export function isEphemeralTagRejection(error) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /ephemeral/i.test(message);
}

/**
 * Create one breakout room: 9007 create → 9002 metadata → confirm the
 * relay's 39000 (createGroupOnRelay's handshake, with one twist). The 9002
 * first declares the channel as the room's `parent`; pyramid accepts that
 * only from an account with a role in the channel ("restricted: must be an
 * admin of the parent group"), so a host who is a plain member gets the
 * same room without the parent tag — the `about` marker names the channel
 * either way, which is all the client needs.
 * @param {any} relayConn a pool.relay(url) connection
 * @param {{id: string, parentId: string, channelName: string, index: number, until?: number | null, selfJoin?: boolean}} room
 *   `selfJoin: false` = the host keeps the assignment to themselves (`join=host` in the marker)
 * @param {{pubkey: string, signer: any}} user
 * @param {{confirmDelayMs?: number}} [opts]
 * @returns {Promise<any>} the relay's kind 39000 for the room
 */
export async function createBreakoutRoom(relayConn, room, user, opts = {}) {
  const { id, parentId, channelName, index, until, selfJoin = true } = room;
  const withParent = breakoutRoomMetadata({
    parentId,
    channelName,
    index,
    until,
    withParent: true,
    selfJoin
  });
  await publishToGroupRelay(relayConn, buildCreateGroupTemplate(id, withParent), user);
  try {
    await publishToGroupRelay(relayConn, buildEditGroupMetadataTemplate(id, withParent), user);
  } catch (err) {
    if (!isParentRoleRejection(err)) throw err;
    const withoutParent = breakoutRoomMetadata({
      parentId,
      channelName,
      index,
      until,
      withParent: false,
      selfJoin
    });
    await publishToGroupRelay(relayConn, buildEditGroupMetadataTemplate(id, withoutParent), user);
  }
  // Give the relay a beat to materialise its addressables before we ask.
  const delay = opts.confirmDelayMs ?? 500;
  if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
  const confirmed = await confirmGroupMetadata(relayConn, id);
  if (!confirmed) throw new Error('breakout room not confirmed by relay');
  return confirmed;
}

/**
 * Publish, treating the relay's "nothing to do" answers as success so a
 * repeated move is idempotent.
 * @param {any} relayConn @param {any} template @param {{pubkey: string, signer: any}} user
 * @param {RegExp} noop
 */
async function publishIdempotent(relayConn, template, user, noop) {
  try {
    await publishToGroupRelay(relayConn, template, user);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!noop.test(message)) throw err;
  }
}

/** Seat `pubkey` in a room (kind 9000, no roles). @param {any} relayConn @param {string} roomId @param {string} pubkey @param {{pubkey: string, signer: any}} user */
export function seatInRoom(relayConn, roomId, pubkey, user) {
  return publishIdempotent(
    relayConn,
    buildPutUserTemplate(roomId, pubkey),
    user,
    /members already/i
  );
}

/**
 * Knock on a room: a member of the channel asks for a seat with their own
 * kind 9021. A relay with the extension (pyramid edufeed-v1.18+) seats a
 * member of the room's parent at once — the roster (kind 39002) then names
 * them; an older relay parks the request as a pending application, which
 * is harmless. "Already a member" and "already pending" count as done.
 * @param {any} relayConn @param {string} roomId @param {{pubkey: string, signer: any}} user
 */
export function knockOnRoom(relayConn, roomId, user) {
  return publishIdempotent(
    relayConn,
    buildJoinRequestTemplate(roomId),
    user,
    /already a member|already pending/i
  );
}

/**
 * Give one's own seat in a room up (kind 9022): a member who walked back to
 * the main room leaves the room's roster, so the host's next seat for them
 * is a change the roster shows. "Not a member" and a room that is already
 * gone count as done.
 * @param {any} relayConn @param {string} roomId @param {{pubkey: string, signer: any}} user
 */
export function leaveRoom(relayConn, roomId, user) {
  return publishIdempotent(
    relayConn,
    buildLeaveRequestTemplate(roomId),
    user,
    /not a member|already left|doesn't exist|unknown member/i
  );
}

/** Take `pubkey` out of a room (kind 9001). @param {any} relayConn @param {string} roomId @param {string} pubkey @param {{pubkey: string, signer: any}} user */
export function unseatFromRoom(relayConn, roomId, pubkey, user) {
  return publishIdempotent(
    relayConn,
    buildRemoveUserTemplate(roomId, pubkey),
    user,
    /left already/i
  );
}

/** Delete a room (kind 9008); a room that is already gone counts as deleted. @param {any} relayConn @param {string} roomId @param {{pubkey: string, signer: any}} user */
export function deleteBreakoutRoom(relayConn, roomId, user) {
  return publishIdempotent(relayConn, buildDeleteGroupTemplate(roomId), user, /doesn't exist/i);
}

/**
 * The parent's current ephemeral children, as the relay reports them to a
 * member of the parent (`{"kinds":[39000], "#ephemeral":[<parent>]}` — the
 * one place the extension relaxes `hidden`). A relay without the extension
 * matches nothing on an unknown tag filter and answers an empty list, which
 * is also what a request that times out yields.
 * @param {any} relayConn a pool.relay(url) connection
 * @param {string} parentId
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<any[]>} kind-39000 events (unfiltered — the caller trusts the relay's key)
 */
export function fetchEphemeralChildren(relayConn, parentId, opts = {}) {
  return firstValueFrom(
    relayConn
      .request(
        { kinds: [GROUP_METADATA_KIND], '#ephemeral': [parentId] },
        { timeout: opts.timeoutMs ?? 5000 }
      )
      .pipe(toArray(), defaultIfEmpty([]))
  ).catch(() => []);
}

/**
 * The relay's refusal for a group it no longer has: pyramid answers a
 * put-user / join request / edit for a deleted room with
 * `group '<id>' doesn't exist` (groups/reject-event.go, virtual.go).
 * @param {unknown} err
 */
export function isGroupGoneRejection(err) {
  const message = String(/** @type {any} */ (err)?.message ?? err ?? '');
  return /doesn't exist|does not exist/i.test(message);
}

/**
 * The newest kind 39004 of each group named — who is live in it (the relay
 * replaces the whole list on every change). One-shot; nothing back means
 * nothing is known.
 * @param {any} relayConn a pool.relay(url) connection
 * @param {string[]} ids group ids (the main room and its rooms)
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<any[]>} kind-39004 events (unfiltered — the caller trusts the relay's key)
 */
export function fetchPresence(relayConn, ids, opts = {}) {
  if (ids.length === 0) return Promise.resolve([]);
  return firstValueFrom(
    relayConn
      .request({ kinds: [39004], '#d': ids }, { timeout: opts.timeoutMs ?? 5000 })
      .pipe(toArray(), defaultIfEmpty([]))
  ).catch(() => []);
}

/**
 * The current kind 39000 of each of the rooms named — alive metadata or the
 * relay's `[deleted]` tombstone. A one-shot resync for a client whose follow
 * subscription may have missed a deletion (the relay sweeps rooms on its
 * own, docs/protocol/nip29-ephemeral-groups.md "How one ends"): nothing back
 * means nothing is known (a timeout, a relay that keeps no tombstones), not
 * that the rooms are gone.
 * @param {any} relayConn a pool.relay(url) connection
 * @param {string[]} roomIds
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<any[]>} kind-39000 events (unfiltered — the caller trusts the relay's key)
 */
export function fetchRoomMetadata(relayConn, roomIds, opts = {}) {
  if (roomIds.length === 0) return Promise.resolve([]);
  return firstValueFrom(
    relayConn
      .request({ kinds: [GROUP_METADATA_KIND], '#d': roomIds }, { timeout: opts.timeoutMs ?? 5000 })
      .pipe(toArray(), defaultIfEmpty([]))
  ).catch(() => []);
}

/**
 * Change a room's deadline: a 9002 that restates the room's whole metadata
 * (pyramid overwrites `livekit` from every edit, and the relay refuses an
 * edit that drops `ephemeral`) with the new `until`. The parent tag is
 * tried first and dropped on the parent-role rejection, like on creation;
 * a relay that refuses the `ephemeral` tag (a room a v1 client created)
 * gets the edit without it, so the `about` marker still carries the time.
 * `until: null` takes the deadline away: `["until",""]` (the extension's
 * clear), and an `about` without `until=`.
 * @param {any} relayConn
 * @param {{id: string, parentId: string, channelName: string, index: number, withParent?: boolean}} room
 * @param {number | null} until unix seconds, null = no deadline
 * @param {{pubkey: string, signer: any}} user
 */
export async function editBreakoutUntil(relayConn, room, until, user) {
  const { id, parentId, channelName, index } = room;
  /** @param {boolean} withParent @param {boolean} withEphemeral */
  const meta = (withParent, withEphemeral) => {
    const {
      ephemeral,
      until: untilTag,
      ...rest
    } = breakoutRoomMetadata({
      parentId,
      channelName,
      index,
      until,
      withParent
    });
    return withEphemeral
      ? { ...rest, ephemeral, until: untilTag, ...(until === null ? { clearUntil: true } : {}) }
      : rest;
  };
  let withParent = room.withParent !== false;
  try {
    await publishToGroupRelay(
      relayConn,
      buildEditGroupMetadataTemplate(id, meta(withParent, true)),
      user
    );
    return;
  } catch (err) {
    if (isParentRoleRejection(err) && withParent) {
      withParent = false;
      try {
        await publishToGroupRelay(
          relayConn,
          buildEditGroupMetadataTemplate(id, meta(false, true)),
          user
        );
        return;
      } catch (err2) {
        if (!isEphemeralTagRejection(err2)) throw err2;
      }
    } else if (!isEphemeralTagRejection(err)) {
      throw err;
    }
  }
  await publishToGroupRelay(
    relayConn,
    buildEditGroupMetadataTemplate(id, meta(withParent, false)),
    user
  );
}
