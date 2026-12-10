/**
 * Pins what CommentInput relies on: applesauce's NoteFactory.reply writes
 * NIP-10 marked e tags (root = thread root, reply = parent) for a reply to a
 * kind 1 reply, also when the parent is CommentList's tree copy.
 *
 * @vitest-environment node
 */
import { describe, it, expect } from 'vitest';
import { NoteFactory } from 'applesauce-common/factories';

const ROOT = 'a'.repeat(64);
const PARENT = 'b'.repeat(64);
const rootAuthor = 'c'.repeat(64);
const parentAuthor = 'd'.repeat(64);

describe('NoteFactory.reply to a kind 1 reply', () => {
  it('keeps the thread root and marks the parent as reply', async () => {
    const parent = {
      kind: 1,
      id: PARENT,
      pubkey: parentAuthor,
      created_at: 1,
      content: 'Cool!',
      tags: [
        ['e', ROOT, '', 'root', rootAuthor],
        ['p', rootAuthor]
      ],
      sig: '',
      replies: []
    };
    const draft = await NoteFactory.reply(parent, 'thanks');
    expect(draft.kind).toBe(1);
    const e = draft.tags.filter((t) => t[0] === 'e');
    expect(e.find((t) => t[3] === 'root')?.[1]).toBe(ROOT);
    expect(e.find((t) => t[3] === 'reply')?.[1]).toBe(PARENT);
    const p = draft.tags.filter((t) => t[0] === 'p').map((t) => t[1]);
    expect(p).toEqual(expect.arrayContaining([rootAuthor, parentAuthor]));
  });
});
