/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import {
  insertImageUrl,
  removeImageUrl,
  imagesInText,
  noteImetaTags
} from '$lib/helpers/noteImages.js';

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
const images = [{ url: URL_1, license }];

describe('insertImageUrl', () => {
  it('starts an empty note with the URL and a fresh line to write on', () => {
    expect(insertImageUrl('', URL_1)).toBe(`${URL_1}\n`);
  });

  it('appends on a line of its own by default', () => {
    expect(insertImageUrl('hello', URL_1)).toBe(`hello\n${URL_1}\n`);
  });

  it('inserts at the cursor, splitting the text around the image', () => {
    expect(insertImageUrl('before after', URL_1, 7)).toBe(`before \n${URL_1}\nafter`);
  });

  it('adds no extra blank line at a line boundary', () => {
    expect(insertImageUrl('one\ntwo', URL_1, 4)).toBe(`one\n${URL_1}\ntwo`);
    expect(insertImageUrl('one\ntwo', URL_1, 3)).toBe(`one\n${URL_1}\ntwo`);
  });
});

describe('removeImageUrl', () => {
  it('takes the URL and its line break out again', () => {
    expect(removeImageUrl(insertImageUrl('one\ntwo', URL_1, 4), URL_1)).toBe('one\ntwo');
    expect(removeImageUrl(`see ${URL_1}`, URL_1)).toBe('see ');
  });
});

describe('images follow the text', () => {
  it('keeps an image only while its URL is in the text', () => {
    expect(imagesInText(`a\n${URL_1}\nb`, images)).toEqual(images);
    expect(imagesInText('a\nb', images)).toEqual([]);
  });

  it('builds an imeta tag from the license for each image in the text', () => {
    expect(noteImetaTags(`a\n${URL_1}`, images)).toEqual([
      ['imeta', `url ${URL_1}`, 'm image/png', `x ${HASH}`, 'dim 800x600']
    ]);
    expect(noteImetaTags('a', images)).toEqual([]);
  });
});
