import { buildImetaTag } from './imeta.js';

/**
 * @typedef {{ url: string, license: import('nostr-tools').NostrEvent | null }} NoteImage
 */

/**
 * A note's text plus its attached images in wire form: each image URL on its
 * own line after the text (clients embed URLs found in the content) and one
 * NIP-92 `imeta` tag per image, its fields taken from the kind 1063 license
 * attestation (`x` is what readers look the license up by).
 * @param {string} text
 * @param {NoteImage[]} images
 * @returns {{ content: string, tags: string[][] }}
 */
export function composeNoteWithImages(text, images) {
  const body = (text || '').trim();
  /** @type {string[][]} */
  const tags = [];
  const urls = [];
  for (const { url, license } of images) {
    if (!body.includes(url)) urls.push(url);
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
  return { content: [body, ...urls].filter(Boolean).join('\n'), tags };
}
