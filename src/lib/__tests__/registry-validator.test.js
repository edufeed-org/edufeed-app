/** @vitest-environment node */
/**
 * validateAgainstRegistry: the JS port of the registry-of-kinds validator
 * (fiatjaf.com/nostr/schema, as patched in ~/coding/nostr/nostrlib branch
 * schema-missing-types). Same semantics: unknown kinds and unknown tags
 * pass, a tag matching several specs is valid when one of them accepts it,
 * generic tags apply when the kind has no spec for the tag. Unlike nak 0.22.3
 * it reports every problem and checks every type the schema uses.
 */
import { describe, it, expect } from 'vitest';
import { validateAgainstRegistry, VALUE_TYPES } from '$lib/protocol/registry-validator.js';
import registrySchema from '$lib/protocol/registry-schema.json';
import upstreamKinds from '$lib/protocol/upstream-kinds.json';
import { KINDS } from '$lib/protocol/kinds.js';

const PK = 'a'.repeat(64);
const ID = 'b'.repeat(64);

/** @type {any} */
const schema = {
  generic_tags: {
    t: { type: 'lowercase', required: true },
    h: { type: 'free', required: true }
  },
  kinds: {
    1: {
      content: { type: 'free' },
      tags: [
        { name: 'p', next: { type: 'pubkey', required: true, next: { type: 'relay' } } },
        { name: 'e', next: { type: 'id', required: true } },
        { name: 'q', next: { type: 'id', required: true } },
        { name: 'q', next: { type: 'addr', required: true } }
      ]
    },
    0: { content: { type: 'json' } },
    31922: {
      content: { type: 'free' },
      required: ['title', 'start'],
      tags: [
        { name: 'title', next: { type: 'free' } },
        { name: 'start', next: { type: 'date', required: true } },
        { name: 'g', next: { type: 'geohash', required: true } },
        { name: 'image', next: { type: 'url', required: true } },
        { name: 'clone', next: { type: 'giturl', required: true, variadic: true } }
      ]
    }
  }
};

/** @param {number} kind @param {string[][]} tags @param {string} [content] */
const ev = (kind, tags, content = '') => ({ kind, tags, content });

describe('validateAgainstRegistry', () => {
  it('accepts a valid event and passes kinds the schema does not know', () => {
    expect(validateAgainstRegistry(ev(1, [['p', PK, 'wss://relay.example/']]), schema)).toEqual([]);
    expect(validateAgainstRegistry(ev(65000, [['p', 'junk']]), schema)).toEqual([]);
  });

  it('reports every problem, not only the first', () => {
    const errors = validateAgainstRegistry(
      ev(1, [
        ['p', 'not-a-pubkey'],
        ['t', 'NotLower'],
        ['e', ID],
        ['p', PK, 'https://not-a-relay']
      ]),
      schema
    );
    expect(errors).toHaveLength(3);
    expect(errors[0]).toMatch(/tag\[0\] p\[1\]: pubkey/);
    expect(errors[1]).toMatch(/tag\[1\] t\[1\]: lowercase/);
    expect(errors[2]).toMatch(/tag\[3\] p\[2\]: relay/);
  });

  it('accepts a tag when one of several specs for it does', () => {
    expect(validateAgainstRegistry(ev(1, [['q', `30023:${PK}:d`]]), schema)).toEqual([]);
    expect(validateAgainstRegistry(ev(1, [['q', 'neither']]), schema)).toHaveLength(1);
  });

  it('checks content, required tags, the d tag and dangling spaces', () => {
    expect(validateAgainstRegistry(ev(0, [], 'not json'), schema)).toEqual([
      'content: invalid json'
    ]);
    expect(validateAgainstRegistry(ev(31922, [['start', '2026-12-24']]), schema)).toEqual([
      'missing tags: title',
      'missing tags: d'
    ]);
    expect(validateAgainstRegistry(ev(1, [['d', 'x']]), schema)).toEqual([
      "tag[0]: 'd' in a non-addressable event"
    ]);
    expect(validateAgainstRegistry(ev(1, [['p', `${PK} `]]), schema)[0]).toMatch(/dangling space/);
  });

  it('checks the types nak 0.22.3 left unchecked', () => {
    const errors = validateAgainstRegistry(
      ev(31922, [
        ['d', 'x'],
        ['title', 'T'],
        ['start', '24.12.2026'],
        ['g', 'u1hcyA'],
        ['image', 'c1c90bc2.jpg'],
        ['clone', 'https://git.example/r.git', 'not a url']
      ]),
      schema
    );
    expect(errors.map((e) => e.split(':')[1].trim())).toEqual(['date', 'geohash', 'url', 'giturl']);
    expect(
      validateAgainstRegistry(
        ev(31922, [
          ['d', 'x'],
          ['title', 'T'],
          ['start', '2026-12-24'],
          ['g', 'u1hcyb'],
          ['image', 'https://x.example/a.png'],
          ['clone', 'git@github.com:a/b.git', 'ssh://git@git.example/r.git']
        ]),
        schema
      )
    ).toEqual([]);
  });

  it('has a validator for every type the snapshot uses', () => {
    /** @type {Set<string>} */
    const used = new Set();
    /** @param {any} spec */
    const walk = (spec) => {
      for (; spec; spec = spec.next) if (spec.type) used.add(spec.type);
    };
    for (const kind of Object.values(registrySchema.kinds)) {
      walk(kind.content);
      for (const tag of kind.tags ?? []) walk(tag.next);
    }
    for (const spec of Object.values(registrySchema.generic_tags)) walk(spec);
    expect([...used].filter((type) => !VALUE_TYPES.has(type))).toEqual([]);
  });

  it('the schema snapshot is in step with kinds.js and upstream-kinds.json', () => {
    // both come from one run of scripts/update-upstream-kinds.mjs
    expect(registrySchema.source.commit).toBe(upstreamKinds.sources.registryOfKinds.commit);
    const missing = KINDS.map((k) => String(k.kind)).filter(
      (kind) => kind in upstreamKinds.kinds && !(kind in registrySchema.kinds)
    );
    expect(missing, 'run scripts/update-upstream-kinds.mjs').toEqual([]);
  });
});
