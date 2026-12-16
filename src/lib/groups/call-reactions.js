// Call reactions on the wire: one reliable LiveKit data message on the topic
// "nostr.reaction" (NIP-29 "Reactions in AV spaces", nostr-protocol/nips#2583).
// The payload is plain UTF-8 text and nothing else: one unicode emoji, or the
// https URL of a custom emoji image. The NIP leaves "an emoji" to the
// receiver; the emoji rule below is ours.

const MAX_EMOJI_LENGTH = 32; // UTF-16 units: long ZWJ sequences + tag flags fit
const MAX_URL_LENGTH = 1024;
const SHORTCODE = /^[A-Za-z0-9_-]{1,64}$/;
// Only emoji code points (pictographs, regional indicators, modifiers, ZWJ,
// variation selectors, keycap/tag parts) — no letters, spaces or markup.
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\p{Emoji_Presentation})+$/u;
const HAS_PICTURE = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;

/**
 * One unicode emoji (sequence) and nothing else.
 * @param {unknown} e
 */
export function isReactionEmoji(e) {
  return (
    typeof e === 'string' &&
    e.length > 0 &&
    e.length <= MAX_EMOJI_LENGTH &&
    EMOJI_ONLY.test(e) &&
    HAS_PICTURE.test(e)
  );
}

/**
 * One https URL of bounded length and nothing else.
 * @param {unknown} url
 * @returns {url is string}
 */
function isHttpsUrl(url) {
  if (typeof url !== 'string' || url.length > MAX_URL_LENGTH || /\s/.test(url)) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * A NIP-30 custom emoji fit to render for everyone: shortcode of letters,
 * digits, `_` and `-`; an https image URL of bounded length.
 * @param {unknown} c
 * @returns {{ shortcode: string, url: string } | null}
 */
export function normalizeCustomEmoji(c) {
  if (!c || typeof c !== 'object') return null;
  const { shortcode, url } = /** @type {{ shortcode?: unknown, url?: unknown }} */ (c);
  if (typeof shortcode !== 'string' || !SHORTCODE.test(shortcode)) return null;
  return isHttpsUrl(url) ? { shortcode, url } : null;
}

/**
 * The text of a reaction, or null when it is not one we send.
 * @param {string | { url: string }} emoji a unicode emoji, or a custom one
 */
export function reactionText(emoji) {
  const text = typeof emoji === 'string' ? emoji : emoji?.url;
  return parseReaction(text) ? text : null;
}

/**
 * A received reaction: an emoji, or the image of a custom one.
 * @param {unknown} text
 * @returns {{ emoji: string } | { url: string } | null}
 */
export function parseReaction(text) {
  if (isReactionEmoji(text)) return { emoji: /** @type {string} */ (text) };
  return isHttpsUrl(text) ? { url: text } : null;
}
