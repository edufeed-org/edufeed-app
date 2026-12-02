/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { composeNoteWithImages } from '$lib/helpers/noteImages.js';

const HASH = 'a'.repeat(64);
const URL_1 = `https://blossom.example/${HASH}.png`;
const license = /** @type {any} */ ({
  kind: 1063,
  tags: [
    ['url', URL_1],
    ['x', HASH],
    ['m', 'image/png'],
    ['dim', '800x600'],
    ['license', 'https://creativecommons.org/licenses/by/4.0/']
  ]
});

describe('composeNoteWithImages', () => {
  it('leaves a note without images untouched', () => {
    expect(composeNoteWithImages(' hello ', [])).toEqual({ content: 'hello', tags: [] });
  });

  it('appends each image URL on its own line and adds an imeta tag from the license', () => {
    const { content, tags } = composeNoteWithImages('hello', [{ url: URL_1, license }]);
    expect(content).toBe(`hello\n${URL_1}`);
    expect(tags).toEqual([['imeta', `url ${URL_1}`, 'm image/png', `x ${HASH}`, 'dim 800x600']]);
  });

  it('makes an image-only note', () => {
    expect(composeNoteWithImages('', [{ url: URL_1, license }]).content).toBe(URL_1);
  });

  it('does not repeat a URL the author already wrote into the text', () => {
    const { content, tags } = composeNoteWithImages(`look ${URL_1}`, [{ url: URL_1, license }]);
    expect(content).toBe(`look ${URL_1}`);
    expect(tags).toHaveLength(1);
  });
});
