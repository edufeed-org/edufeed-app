/**
 * Tests for createCommunityRepost and createCommunityReposts helpers
 *
 * Runs the REAL applesauce v6 ShareFactory (and the app's finalizeDraft
 * wrapper); only the publish service is mocked, so the produced repost
 * template (kind, e/a tags, content) is asserted for real.
 *
 * @vitest-environment node
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockPublishEventOptimistic = vi.fn();

vi.mock('$lib/services/publish-service.js', () => ({
  publishEventOptimistic: (/** @type {any[]} */ ...args) => mockPublishEventOptimistic(...args)
}));

vi.mock('$lib/services/relay-service.svelte.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getPrimaryWriteRelay: vi.fn(async () => 'wss://author-outbox.example/')
}));

import { addSeenRelay } from 'applesauce-core/helpers';
import { validateAgainstRegistry } from '$lib/protocol/registry-validator.js';
import registrySchema from '$lib/protocol/registry-schema.json';
import {
  createCommunityRepost,
  createCommunityReposts,
  createRepost
} from '$lib/helpers/communityRepost.js';

/** @type {any} */
let lastSignedEvent = null;
const fakeSigner = {
  signEvent: vi.fn(async (/** @type {any} */ template) => {
    lastSignedEvent = { ...template, id: 'repost-id', pubkey: 'my-pubkey', sig: 'sig123' };
    return lastSignedEvent;
  })
};

const fakeEvent = {
  id: 'event123',
  kind: 30023,
  pubkey: 'author-pubkey',
  created_at: 1000000,
  tags: [
    ['d', 'my-article'],
    ['title', 'Test Article']
  ],
  content: 'Hello world',
  sig: 'author-sig'
};

const fakeNonReplaceableEvent = {
  id: 'event456',
  kind: 1,
  pubkey: 'author-pubkey',
  created_at: 1000000,
  tags: [],
  content: 'A short note',
  sig: 'author-sig'
};

beforeEach(() => {
  vi.clearAllMocks();
  lastSignedEvent = null;
});

describe('createCommunityReposts (batch)', () => {
  it('creates a single repost with multiple h-tags for multiple communities', async () => {
    const result = await createCommunityReposts(
      fakeEvent,
      ['comm-a', 'comm-b', 'comm-c'],
      fakeSigner
    );

    expect(result).toBe(true);

    // Only ONE sign call for all 3 communities
    expect(fakeSigner.signEvent).toHaveBeenCalledTimes(1);

    // Template should be a kind 16 generic repost referencing the article
    const signedTemplate = fakeSigner.signEvent.mock.calls[0][0];
    expect(signedTemplate.kind).toBe(16);
    expect(signedTemplate.tags.some((/** @type {string[]} */ t) => t[0] === 'e')).toBe(true);
    expect(
      signedTemplate.tags.some(
        (/** @type {string[]} */ t) => t[0] === 'a' && t[1] === '30023:author-pubkey:my-article'
      )
    ).toBe(true);

    // Template should have all 3 h-tags
    expect(signedTemplate.tags).toContainEqual(['h', 'comm-a']);
    expect(signedTemplate.tags).toContainEqual(['h', 'comm-b']);
    expect(signedTemplate.tags).toContainEqual(['h', 'comm-c']);

    // publishEventOptimistic called with signed event + community pubkeys
    // (+ discoverability relays, see repostTargetRelays)
    expect(mockPublishEventOptimistic).toHaveBeenCalledWith(
      lastSignedEvent,
      ['comm-a', 'comm-b', 'comm-c'],
      expect.objectContaining({ additionalRelays: expect.any(Array) })
    );
  });

  it('clears content for replaceable events with a-tag', async () => {
    await createCommunityReposts(fakeEvent, ['comm-a'], fakeSigner);

    const signedTemplate = fakeSigner.signEvent.mock.calls[0][0];
    expect(signedTemplate.content).toBe('');
  });

  it('keeps content for non-replaceable events without a-tag', async () => {
    await createCommunityReposts(fakeNonReplaceableEvent, ['comm-a'], fakeSigner);

    const signedTemplate = fakeSigner.signEvent.mock.calls[0][0];
    expect(signedTemplate.tags.some((/** @type {string[]} */ t) => t[0] === 'a')).toBe(false);
    expect(JSON.parse(signedTemplate.content)).toMatchObject({
      id: 'event456',
      kind: 1,
      content: 'A short note'
    });
  });

  // NIP-70: "reposts of protected events MUST NOT embed the event". The
  // reference (e tag + relay hint) stays, so the repost still resolves on the
  // relays that hold the original.
  it('never embeds a protected event in the repost', async () => {
    const protectedNote = { ...fakeNonReplaceableEvent, tags: [['-']] };
    await createCommunityReposts(protectedNote, ['comm-a'], fakeSigner);

    const signedTemplate = fakeSigner.signEvent.mock.calls[0][0];
    expect(signedTemplate.content).toBe('');
    expect(signedTemplate.content).not.toContain('A short note');
    expect(
      signedTemplate.tags.some((/** @type {string[]} */ t) => t[0] === 'e' && t[1] === 'event456')
    ).toBe(true);
  });

  it('returns true immediately for empty community list', async () => {
    const result = await createCommunityReposts(fakeEvent, [], fakeSigner);

    expect(result).toBe(true);
    expect(fakeSigner.signEvent).not.toHaveBeenCalled();
    expect(mockPublishEventOptimistic).not.toHaveBeenCalled();
  });
});

describe('createCommunityRepost (single, backward compat)', () => {
  it('creates a NIP-18 repost with h-tag for community targeting', async () => {
    const result = await createCommunityRepost(fakeEvent, 'community-pubkey-abc', fakeSigner);

    expect(result).toBe(true);
    expect(fakeSigner.signEvent).toHaveBeenCalledTimes(1);

    const signedTemplate = fakeSigner.signEvent.mock.calls[0][0];
    expect(signedTemplate.tags).toContainEqual(['h', 'community-pubkey-abc']);

    expect(mockPublishEventOptimistic).toHaveBeenCalledWith(
      lastSignedEvent,
      ['community-pubkey-abc'],
      expect.objectContaining({ additionalRelays: expect.any(Array) })
    );
  });
});

/**
 * A share of a DELETED event is a dangling pointer: the repost publishes fine,
 * but no other user can resolve the target, so the content simply never
 * appears for them. That is exactly what happened — a resource its author had
 * deleted 17 days earlier was still sitting in the sharer's local eventStore,
 * so the picker offered it and the share silently went nowhere (laoc,
 * 2026-08-24).
 */
describe('sharing a deleted event', () => {
  const AUTHOR = '65a652cbd6e2717da31f214ff417993260bc972136752ba1ab53dd3af5a21b02';
  const deletedResource = {
    id: 'bdaec4c05420d3e7230734cf7739e32d7a824eaa44a25bcbdb67ce70df5afb1a',
    kind: 30142,
    pubkey: AUTHOR,
    created_at: 1780000000,
    tags: [['d', 'https://phaidra.kphvie.ac.at/o:4192']],
    content: '',
    sig: 'author-sig'
  };

  it('refuses the share and signs nothing', async () => {
    const { eventStore } = await import('$lib/stores/nostr-infrastructure.svelte.js');
    eventStore.add({
      kind: 5,
      id: 'd'.repeat(64),
      pubkey: AUTHOR,
      created_at: 1786098496,
      content: '',
      sig: 'deletion-sig',
      tags: [
        ['k', '30142'],
        ['e', deletedResource.id],
        ['a', `30142:${AUTHOR}:https://phaidra.kphvie.ac.at/o:4192`]
      ]
    });

    const result = await createCommunityReposts(deletedResource, ['community-abc'], fakeSigner);

    expect(result).toBe(false);
    expect(fakeSigner.signEvent).not.toHaveBeenCalled();
    expect(mockPublishEventOptimistic).not.toHaveBeenCalled();
  });

  // The author's OTHER resources are untouched — a deletion names one address.
  //
  // Built as a fresh literal, NOT `{...deletedResource, tags: [...]}`: the
  // deletion check memoises `Symbol(replaceable-identifier)` onto the event it
  // inspects, and an object spread copies own symbols — so a sibling spread
  // from a checked event inherits the ORIGINAL's address and is judged deleted.
  // Measured, not reasoned about. Same family as the applesauce memoisation
  // hazards in AGENTS.md.
  it('still shares a sibling the same author did not delete', async () => {
    const sibling = {
      id: 'f'.repeat(64),
      kind: 30142,
      pubkey: AUTHOR,
      created_at: 1780000000,
      tags: [['d', 'https://phaidra.kphvie.ac.at/o:4202']],
      content: '',
      sig: 'author-sig'
    };

    const result = await createCommunityReposts(sibling, ['community-abc'], fakeSigner);

    expect(result).toBe(true);
    expect(fakeSigner.signEvent).toHaveBeenCalledTimes(1);
  });
});

describe('createRepost (plain, no community)', () => {
  it('signs one repost without h-tags and sends it to the reposted author', async () => {
    const { createRepost } = await import('$lib/helpers/communityRepost.js');
    const result = await createRepost(fakeNonReplaceableEvent, fakeSigner);

    expect(result).toBe(true);
    expect(fakeSigner.signEvent).toHaveBeenCalledTimes(1);
    const template = fakeSigner.signEvent.mock.calls[0][0];
    expect(template.kind).toBe(6);
    expect(template.tags).toContainEqual(expect.arrayContaining(['e', 'event456']));
    expect(template.tags.some((/** @type {string[]} */ t) => t[0] === 'h')).toBe(false);
    expect(mockPublishEventOptimistic.mock.calls[0][1]).toEqual(['author-pubkey']);
  });

  it('never embeds a protected note', async () => {
    const { createRepost } = await import('$lib/helpers/communityRepost.js');
    await createRepost({ ...fakeNonReplaceableEvent, id: 'event789', tags: [['-']] }, fakeSigner);
    expect(fakeSigner.signEvent.mock.calls[0][0].content).toBe('');
  });
});

describe('relay hints (NIP-18: the e tag MUST name a relay)', () => {
  /** @param {string[][]} tags @param {string} name */
  const tag = (tags, name) => tags.find((t) => t[0] === name);

  it('points e and a at a relay the event was seen on, p at the author outbox', async () => {
    const seen = { ...fakeEvent, id: 'seen-event' };
    addSeenRelay(seen, 'wss://relay.edufeed.org/');

    await createCommunityRepost(seen, 'comm-a', fakeSigner);

    const { tags } = fakeSigner.signEvent.mock.calls[0][0];
    expect(tag(tags, 'e')).toEqual(['e', 'seen-event', 'wss://relay.edufeed.org/']);
    expect(tag(tags, 'a')).toEqual([
      'a',
      '30023:author-pubkey:my-article',
      'wss://relay.edufeed.org/'
    ]);
    expect(tag(tags, 'p')).toEqual(['p', 'author-pubkey', 'wss://author-outbox.example/']);
  });

  it('fits the registry-of-kinds schema, apart from its content rule', async () => {
    const PK = 'c'.repeat(64);
    const article = { ...fakeEvent, id: 'f'.repeat(64), pubkey: PK };
    addSeenRelay(article, 'wss://relay.edufeed.org/');

    await createCommunityRepost(article, 'e'.repeat(64), fakeSigner);

    // The schema wants JSON content on every kind 16; NIP-18 allows it empty
    // when an a tag is present (docs/protocol/upstream-issues.md). When this
    // fails because the list is empty, upstream fixed it: remove the entry.
    expect(
      validateAgainstRegistry(
        fakeSigner.signEvent.mock.calls[0][0],
        /** @type {any} */ (registrySchema)
      )
    ).toEqual(['content: invalid json']);
  });

  it("falls back to the author's outbox when the event has no seen relay", async () => {
    await createRepost({ ...fakeNonReplaceableEvent, id: 'unseen' }, fakeSigner);

    const { tags } = fakeSigner.signEvent.mock.calls[0][0];
    expect(tag(tags, 'e')).toEqual(['e', 'unseen', 'wss://author-outbox.example/']);
  });
});
