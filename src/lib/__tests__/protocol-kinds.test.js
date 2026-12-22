/** @vitest-environment node */
// The kind registry (src/lib/protocol/kinds.js) is the one list of every
// Nostr event kind the app reads or writes. These tests keep it true:
// a kind used in code without an entry, an entry nothing uses any more, and
// a kind of our own that someone else registered upstream all fail here.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { KINDS, KIND_STATUSES } from '$lib/protocol/kinds.js';
import { renderKindsDoc } from '$lib/protocol/kinds-doc.js';
import upstreamSnapshot from '$lib/protocol/upstream-kinds.json';

/**
 * @typedef {{ url: string, commit: string }} UpstreamSource
 * @type {{ sources: { registryOfKinds: UpstreamSource, nips?: UpstreamSource }, kinds: Record<string, string> }}
 */
const upstream = upstreamSnapshot;

const ROOT = join(import.meta.dirname, '..', '..', '..');
const SRC = join(ROOT, 'src');

/**
 * Source files that can carry kind numbers: app code, not tests, generated
 * files or the registry itself (which would make every entry look used).
 * @param {string} [dir]
 * @param {string[]} [out]
 * @returns {string[]}
 */
function sourceFiles(dir = SRC, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (['__tests__', 'paraglide', 'data', 'protocol'].includes(name)) continue;
      sourceFiles(path, out);
    } else if (/\.(js|svelte)$/.test(name) && !name.endsWith('.test.js')) {
      out.push(path);
    }
  }
  return out;
}

const files = sourceFiles().map((path) => ({ path, text: readFileSync(path, 'utf8') }));

/**
 * Kind numbers in the forms code uses to name a kind: a `kinds: [...]`
 * filter, `kind: N` / `kind === N`, and constants named `*KIND* = N`.
 * Arrays and switch cases are not detected; that is why entries may also
 * name kinds the scan cannot see.
 */
const PATTERNS = [
  /kinds\s*:\s*\[([\d,\s]+)\]/g,
  /\bkind\s*(?:===?|:)\s*(\d+)\b/g,
  /\b[A-Z_]*KIND[A-Z_]*\s*=\s*(\d+)\b/g
];

function kindLiterals() {
  /** @type {Map<number, string>} kind → first file using it */
  const found = new Map();
  for (const { path, text } of files) {
    for (const pattern of PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        for (const n of match[1].split(',')) {
          if (!n.trim()) continue;
          const kind = Number(n);
          if (!found.has(kind)) found.set(kind, relative(ROOT, path));
        }
      }
    }
  }
  return found;
}

const byKind = new Map(KINDS.map((entry) => [entry.kind, entry]));

describe('kind registry', () => {
  it('has well-formed, unique entries', () => {
    const seen = new Set();
    for (const entry of KINDS) {
      expect(Number.isInteger(entry.kind), `kind ${entry.kind}`).toBe(true);
      expect(entry.kind).toBeGreaterThanOrEqual(0);
      expect(entry.kind).toBeLessThan(65536);
      expect(seen.has(entry.kind), `duplicate kind ${entry.kind}`).toBe(false);
      seen.add(entry.kind);
      expect(entry.name, `name of ${entry.kind}`).toMatch(/\S/);
      expect(entry.spec, `spec of ${entry.kind}`).toMatch(/\S/);
      expect(KIND_STATUSES, `status of ${entry.kind}`).toContain(entry.status);
    }
  });

  it('is sorted by kind', () => {
    const kinds = KINDS.map((e) => e.kind);
    expect(kinds).toEqual([...kinds].sort((a, b) => a - b));
  });

  it('has an entry for every kind the code names', () => {
    const missing = [...kindLiterals()]
      .filter(([kind]) => !byKind.has(kind))
      .map(([kind, file]) => `${kind} (${file})`);
    expect(missing, 'add these kinds to src/lib/protocol/kinds.js').toEqual([]);
  });

  it('lists no kind the code no longer mentions', () => {
    const unused = KINDS.filter(
      ({ kind }) => !files.some(({ text }) => new RegExp(`\\b${kind}\\b`).test(text))
    ).map((e) => e.kind);
    expect(unused, 'remove these entries or the code lost a kind').toEqual([]);
  });
});

describe('docs/protocol/kinds.md', () => {
  it('is generated from the current registry', () => {
    const committed = readFileSync(join(ROOT, 'docs', 'protocol', 'kinds.md'), 'utf8');
    expect(committed, 'run: node scripts/generate-kinds-doc.mjs').toBe(renderKindsDoc());
  });
});

describe('kind registry against upstream (registry-of-kinds)', () => {
  it('names the upstream sources it was compared with', () => {
    expect(upstream.sources.registryOfKinds.commit).toMatch(/^[0-9a-f]{40}$/);
    // the nips README is a source only while it still has a kind table
    if (upstream.sources.nips) expect(upstream.sources.nips.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(Object.keys(upstream.kinds).length).toBeGreaterThan(200);
  });

  it('claims no upstream kind as our own (a collision)', () => {
    const collisions = KINDS.filter(
      (e) => (e.status === 'app' || e.status === 'draft') && String(e.kind) in upstream.kinds
    ).map((e) => `${e.kind}: ours "${e.name}", upstream "${upstream.kinds[e.kind]}"`);
    expect(collisions).toEqual([]);
  });

  it('marks a kind registered only when registry-of-kinds has it', () => {
    const wrong = KINDS.filter(
      (e) => e.status === 'registered' && !(String(e.kind) in upstream.kinds)
    ).map((e) => e.kind);
    expect(wrong).toEqual([]);
  });
});
