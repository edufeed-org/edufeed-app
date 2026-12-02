import { buildImetaTag } from './imeta.js';

/**
 * @typedef {{ url: string, license: import('nostr-tools').NostrEvent | null }} NoteImage
 */

/**
 * Put an image URL into a note's text on a line of its own, at `at` (value
 * offset; default: the end). The author writes around it and moves it like
 * any other text.
 * @param {string} text
 * @param {string} url
 * @param {number} [at]
 * @returns {string}
 */
export function insertImageUrl(text, url, at = text.length) {
  const before = text.slice(0, at);
  const after = text.slice(at);
  return (
    before +
    (before && !before.endsWith('\n') ? '\n' : '') +
    url +
    (after.startsWith('\n') ? '' : '\n') +
    after
  );
}

/**
 * Take an image URL (and the line break after it) out of a note's text.
 * @param {string} text
 * @param {string} url
 * @returns {string}
 */
export function removeImageUrl(text, url) {
  return text.split(`${url}\n`).join('').split(url).join('');
}

/**
 * The images still referenced in the text: deleting a URL from the text
 * drops the image.
 * @param {string} text
 * @param {NoteImage[]} images
 * @returns {NoteImage[]}
 */
export function imagesInText(text, images) {
  return images.filter((image) => text.includes(image.url));
}

/**
 * One NIP-92 `imeta` tag per image whose URL is in the text, its fields taken
 * from the kind 1063 license attestation (`x` is what readers look the
 * license up by).
 * @param {string} text
 * @param {NoteImage[]} images
 * @returns {string[][]}
 */
export function noteImetaTags(text, images) {
  /** @type {string[][]} */
  const tags = [];
  for (const { url, license } of imagesInText(text, images)) {
    /** @param {string} name */
    const field = (name) => license?.tags.find((t) => t[0] === name)?.[1];
    const tag = buildImetaTag({
      url,
      type: field('m'),
      sha256: field('x'),
      dimensions: field('dim')
    });
    if (tag) tags.push(tag);
  }
  return tags;
}
