/**
 * "Aktivität" in Meine Inhalte: which content a reaction
 * (kind 7, NIP-25), a URL reaction (kind 17) or a comment (kind 1111, NIP-22)
 * of the user points to. Pure: tags in, NIP-19 identifier or URL out.
 */
import { nip19 } from 'nostr-tools';

export const ACTIVITY_KINDS = [7, 17, 1111];

// Waves (reactions to profiles) and chat messages have no content page.
const SKIPPED_TARGET_KINDS = new Set(['0', '9']);

const HEX64 = /^[0-9a-f]{64}$/;

/** @param {string[][]} tags @param {string} name */
const lastTag = (tags, name) => tags.findLast((t) => t[0] === name && t[1]);

/** @param {string | undefined} hint */
const relaysOf = (hint) => (hint?.startsWith('wss://') || hint?.startsWith('ws://') ? [hint] : []);

/**
 * `kind:pubkey:d` → naddr. The d-tag may contain colons (URLs).
 * @param {string[]} tag
 */
function naddrFromATag(tag) {
  const [kind, pubkey, ...rest] = tag[1].split(':');
  if (!/^\d+$/.test(kind) || !HEX64.test(pubkey)) return null;
  return nip19.naddrEncode({
    kind: Number(kind),
    pubkey,
    identifier: rest.join(':'),
    relays: relaysOf(tag[2])
  });
}

/** @param {string[]} tag @param {string | undefined} author */
function neventFromETag(tag, author) {
  if (!HEX64.test(tag[1])) return null;
  return nip19.neventEncode({
    id: tag[1],
    relays: relaysOf(tag[2]),
    ...(author && HEX64.test(author) ? { author } : {})
  });
}

/** @param {string | undefined} value */
const httpUrl = (value) => (value && /^https?:\/\//.test(value) ? value : null);

/**
 * @param {{ kind: number, tags: string[][] }} event
 * @returns {{ identifier: string } | { url: string } | null}
 */
export function activityTarget(event) {
  const tags = event?.tags ?? [];
  let a, e, i, author;
  if (event?.kind === 7) {
    if (SKIPPED_TARGET_KINDS.has(lastTag(tags, 'k')?.[1] ?? '')) return null;
    // NIP-25: the reacted-to event is the last e tag, its author the last p tag.
    a = lastTag(tags, 'a');
    e = lastTag(tags, 'e');
    author = e?.[3] || lastTag(tags, 'p')?.[1];
  } else if (event?.kind === 17) {
    i = lastTag(tags, 'i');
  } else if (event?.kind === 1111) {
    if (SKIPPED_TARGET_KINDS.has(lastTag(tags, 'K')?.[1] ?? '')) return null;
    // The root scope, not the parent: a reply still belongs to the article.
    a = lastTag(tags, 'A');
    e = lastTag(tags, 'E');
    i = lastTag(tags, 'I');
    author = e?.[3] || lastTag(tags, 'P')?.[1];
  } else {
    return null;
  }
  const identifier = (a && naddrFromATag(a)) || (e && neventFromETag(e, author));
  if (identifier) return { identifier };
  const url = httpUrl(i?.[1]);
  return url ? { url } : null;
}

/**
 * What to show for a reaction: '+' / '' as 👍, '-' as 👎, a NIP-30 custom
 * emoji as its image URL, anything else as written.
 * @param {{ content: string, tags: string[][] }} event
 * @returns {{ text: string } | { image: string, shortcode: string }}
 */
export function reactionDisplay(event) {
  const content = (event?.content ?? '').trim();
  if (content === '+' || content === '') return { text: '👍' };
  if (content === '-') return { text: '👎' };
  const custom = /^:([\w-]+):$/.exec(content);
  const url = custom && event.tags?.find((t) => t[0] === 'emoji' && t[1] === custom[1])?.[2];
  if (custom && httpUrl(url ?? undefined))
    return { image: /** @type {string} */ (url), shortcode: custom[1] };
  return { text: content };
}
