#!/usr/bin/env node
// Refresh src/lib/protocol/upstream-kinds.json: the kinds upstream Nostr has
// a name for, used by the kind-registry test to find collisions.
//
// Usage:
//   node scripts/update-upstream-kinds.mjs <registry-of-kinds checkout> <nips checkout>
//
// Both are plain git clones (github.com/nostr-protocol/registry-of-kinds and
// github.com/nostr-protocol/nips); pull them first. The snapshot records
// which commit of each was read, so a test failure names its source.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const [registryDir, nipsDir] = process.argv.slice(2);
if (!registryDir || !nipsDir) {
  console.error('usage: update-upstream-kinds.mjs <registry-of-kinds dir> <nips dir>');
  process.exit(1);
}

const commitOf = (dir) =>
  execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

/** @type {Record<string, string>} */
const kinds = {};

// registry-of-kinds: `kinds:` map in schema.yaml, two-space indented numbers
// each followed by a `description:` line.
let current = null;
for (const line of readFileSync(join(registryDir, 'schema.yaml'), 'utf8').split('\n')) {
  const head = line.match(/^ {2}(\d+):\s*$/);
  if (head) {
    current = head[1];
    continue;
  }
  const description = line.match(/^ {4}description:\s*"?(.*?)"?\s*$/);
  if (description && current !== null && !(current in kinds)) kinds[current] = description[1];
}

// nips README: the "Event Kinds" table. A row's first cell is a kind or a
// range (`5000-5999`); ranges are skipped, they name no single kind.
const readme = readFileSync(join(nipsDir, 'README.md'), 'utf8');
const table = readme.slice(readme.indexOf('## Event Kinds'), readme.indexOf('## Message types'));
for (const row of table.split('\n')) {
  const cells = row.match(/^\|\s*`(\d+)`\s*\|\s*([^|]+?)\s*\|/);
  if (cells && !(cells[1] in kinds)) kinds[cells[1]] = cells[2];
}

const sorted = Object.fromEntries(
  Object.entries(kinds).sort((a, b) => Number(a[0]) - Number(b[0]))
);
const snapshot = {
  sources: {
    registryOfKinds: {
      url: 'https://github.com/nostr-protocol/registry-of-kinds',
      commit: commitOf(registryDir)
    },
    nips: { url: 'https://github.com/nostr-protocol/nips', commit: commitOf(nipsDir) }
  },
  kinds: sorted
};

const out = new URL('../src/lib/protocol/upstream-kinds.json', import.meta.url);
writeFileSync(out, JSON.stringify(snapshot, null, 2) + '\n');
console.log(`${Object.keys(sorted).length} kinds written to ${out.pathname}`);
