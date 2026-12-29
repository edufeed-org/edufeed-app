/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import {
  isReactionEmoji,
  normalizeCustomEmoji,
  reactionText,
  parseReaction
} from '$lib/groups/call-reactions.js';

describe('isReactionEmoji: any single unicode emoji, nothing else', () => {
  it.each(['👍', '❤️', '🎉', '👍🏽', '👩‍💻', '🇩🇪', '1️⃣', '🏳️‍🌈', '🫶'])('accepts %s', (e) => {
    expect(isReactionEmoji(e)).toBe(true);
  });
  it.each(['', 'a', 'hi', '💣 boom', '12', ' ', '<img>', '👍'.repeat(20), 42, null])(
    'refuses %s',
    (e) => {
      expect(isReactionEmoji(e)).toBe(false);
    }
  );
});

describe('normalizeCustomEmoji: NIP-30 shortcode + https image only', () => {
  it('keeps a valid shortcode and https url', () => {
    expect(normalizeCustomEmoji({ shortcode: 'party_parrot', url: 'https://x.org/p.gif' })).toEqual(
      { shortcode: 'party_parrot', url: 'https://x.org/p.gif' }
    );
  });
  it.each([
    [{ shortcode: 'ok', url: 'http://x.org/p.gif' }],
    [{ shortcode: 'ok', url: 'javascript:alert(1)' }],
    [{ shortcode: 'ok', url: 'data:image/png;base64,AAAA' }],
    [{ shortcode: 'ok', url: 'https://x.org/' + 'a'.repeat(1100) }],
    [{ shortcode: 'not ok', url: 'https://x.org/p.gif' }],
    [{ shortcode: 'a'.repeat(65), url: 'https://x.org/p.gif' }],
    [{ shortcode: '', url: 'https://x.org/p.gif' }],
    [{ shortcode: 'ok' }],
    ['nope'],
    [null]
  ])('refuses %j', (c) => {
    expect(normalizeCustomEmoji(c)).toBeNull();
  });
});

// NIP-29 "Reactions in AV spaces": the payload is plain text and nothing
// else, one unicode emoji or one https URL of a custom emoji image.
describe('reactions on the wire', () => {
  it('a unicode reaction is the emoji itself', () => {
    expect(reactionText('👍')).toBe('👍');
  });

  it('a custom emoji is the https URL of its image', () => {
    expect(reactionText({ url: 'https://x.org/p.gif' })).toBe('https://x.org/p.gif');
  });

  it('refuses to build an invalid one', () => {
    expect(reactionText('hello')).toBeNull();
    expect(reactionText({ url: 'http://x' })).toBeNull();
    expect(reactionText({ url: 'https://x.org/' + 'a'.repeat(1100) })).toBeNull();
  });

  it('reads an emoji and an https URL', () => {
    expect(parseReaction('🫶')).toEqual({ emoji: '🫶' });
    expect(parseReaction('https://x.org/p.gif')).toEqual({ url: 'https://x.org/p.gif' });
  });

  it.each([
    'boom',
    '💣 boom',
    ' 👍',
    '',
    'http://x.org/p.gif',
    'javascript:alert(1)',
    'data:image/png;base64,AAAA',
    'https://x.org/p.gif https://x.org/q.gif',
    'https://x.org/' + 'a'.repeat(1100),
    '{"t":"react","e":"👍"}'
  ])('drops %j', (text) => {
    expect(parseReaction(text)).toBeNull();
  });
});
