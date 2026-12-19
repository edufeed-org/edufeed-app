/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { nip19 } from 'nostr-tools';
import { activityTarget, reactionDisplay } from '$lib/helpers/my-activity.js';

const PK = 'a'.repeat(64);
const ID = 'b'.repeat(64);

/** @param {string} id */
const decode = (id) => /** @type {any} */ (nip19.decode(id));

describe('activityTarget', () => {
  it('reaction to an addressable event → naddr with the hint (d-tag with colons kept)', () => {
    const t = /** @type {any} */ (
      activityTarget({
        kind: 7,
        tags: [
          ['e', ID],
          ['a', `30142:${PK}:https://x.org/a`, 'wss://r.example/'],
          ['k', '30142']
        ]
      })
    );
    const d = decode(t.identifier);
    expect(d.type).toBe('naddr');
    expect(d.data).toMatchObject({ kind: 30142, pubkey: PK, identifier: 'https://x.org/a' });
    expect(d.data.relays).toEqual(['wss://r.example/']);
  });

  it('reaction to a note → nevent of the LAST e tag with the p author', () => {
    const t = /** @type {any} */ (
      activityTarget({
        kind: 7,
        tags: [
          ['e', 'c'.repeat(64)],
          ['e', ID],
          ['p', PK]
        ]
      })
    );
    const d = decode(t.identifier);
    expect(d.type).toBe('nevent');
    expect(d.data).toMatchObject({ id: ID, author: PK });
  });

  it('skips waves and chat reactions', () => {
    expect(
      activityTarget({
        kind: 7,
        tags: [
          ['e', ID],
          ['k', '0']
        ]
      })
    ).toBeNull();
    expect(
      activityTarget({
        kind: 7,
        tags: [
          ['e', ID],
          ['k', '9']
        ]
      })
    ).toBeNull();
  });

  it('comment → root scope (A), not the parent', () => {
    const t = /** @type {any} */ (
      activityTarget({
        kind: 1111,
        tags: [
          ['A', `30023:${PK}:post`],
          ['K', '30023'],
          ['e', ID],
          ['k', '1111']
        ]
      })
    );
    expect(decode(t.identifier).data).toMatchObject({ kind: 30023, identifier: 'post' });
  });

  it('URL comment and URL reaction → the URL', () => {
    expect(activityTarget({ kind: 1111, tags: [['I', 'https://x.org/p']] })).toEqual({
      url: 'https://x.org/p'
    });
    expect(activityTarget({ kind: 17, tags: [['i', 'https://x.org/p']] })).toEqual({
      url: 'https://x.org/p'
    });
  });

  it('null for malformed or unknown targets', () => {
    expect(activityTarget({ kind: 7, tags: [['e', 'nothex']] })).toBeNull();
    expect(activityTarget({ kind: 7, tags: [['a', 'x:y:z']] })).toBeNull();
    expect(activityTarget({ kind: 17, tags: [['i', 'isbn:123']] })).toBeNull();
    expect(activityTarget({ kind: 1, tags: [['e', ID]] })).toBeNull();
  });
});

describe('reactionDisplay', () => {
  it('maps +, empty and -', () => {
    expect(reactionDisplay({ content: '+', tags: [] })).toEqual({ text: '👍' });
    expect(reactionDisplay({ content: '', tags: [] })).toEqual({ text: '👍' });
    expect(reactionDisplay({ content: '-', tags: [] })).toEqual({ text: '👎' });
    expect(reactionDisplay({ content: '🔥', tags: [] })).toEqual({ text: '🔥' });
  });

  it('custom emoji → image only with an http(s) URL', () => {
    expect(
      reactionDisplay({ content: ':party:', tags: [['emoji', 'party', 'https://e.x/p.png']] })
    ).toEqual({ image: 'https://e.x/p.png', shortcode: 'party' });
    expect(
      reactionDisplay({ content: ':party:', tags: [['emoji', 'party', 'javascript:x']] })
    ).toEqual({ text: ':party:' });
  });
});
