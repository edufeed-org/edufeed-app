#!/usr/bin/env node
// Refresh src/lib/protocol/upstream-kinds.json: the kinds upstream Nostr has
// a name for, used by the kind-registry test to find collisions; and
// src/lib/protocol/registry-schema.json: the registry-of-kinds schema of the
// kinds the app uses (kinds.js), used by protocol-schema.test.js to check
// the tags the app writes.
//
// Usage:
//   node scripts/update-upstream-kinds.mjs <registry-of-kinds checkout> [<nips checkout>]
//
// registry-of-kinds (github.com/nostr-protocol/registry-of-kinds) is the
// source: upstream points to it for the list of kinds. The NIPs README
// (github.com/nostr-protocol/nips) once had an "Event Kinds" table too; it
// was removed in December 2026. A nips checkout is still read when given, in
// case a table is there, and the script says when it is not. Pull the
// clones first. The snapshot records which commit of each source it read.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { parse } from 'yaml';
import { KINDS } from '../src/lib/protocol/kinds.js';

const [registryDir, nipsDir] = process.argv.slice(2);
if (!registryDir) {
  console.error('usage: update-upstream-kinds.mjs <registry-of-kinds dir> [<nips dir>]');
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

// nips README: the "Event Kinds" table, when there still is one. A row's
// first cell is a kind or a range (`5000-5999`); ranges name no single kind.
let tableRows = 0;
if (nipsDir) {
  const readme = readFileSync(join(nipsDir, 'README.md'), 'utf8');
  const table = readme.slice(readme.indexOf('## Event Kinds'), readme.indexOf('## Message types'));
  for (const row of table.split('\n')) {
    const cells = row.match(/^\|\s*`(\d+)`\s*\|\s*([^|]+?)\s*\|/);
    if (!cells) continue;
    tableRows++;
    if (!(cells[1] in kinds)) kinds[cells[1]] = cells[2];
  }
  if (tableRows === 0) {
    console.warn(
      'nips README has no kind table (upstream moved the list to registry-of-kinds); using registry-of-kinds alone'
    );
  }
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
    // only when the nips README contributed kinds
    ...(tableRows > 0
      ? { nips: { url: 'https://github.com/nostr-protocol/nips', commit: commitOf(nipsDir) } }
      : {})
  },
  kinds: sorted
};

const out = new URL('../src/lib/protocol/upstream-kinds.json', import.meta.url);
writeFileSync(out, JSON.stringify(snapshot, null, 2) + '\n');
console.log(`${Object.keys(sorted).length} kinds written to ${out.pathname}`);

// The schema of our kinds, anchors resolved, descriptions dropped.
const registry = parse(readFileSync(join(registryDir, 'schema.yaml'), 'utf8'), {
  maxAliasCount: -1
});
/** @param {any} spec */
const stripDescriptions = (spec) =>
  JSON.parse(JSON.stringify(spec, (key, value) => (key === 'description' ? undefined : value)));
/** @type {Record<string, any>} */
const ourKinds = {};
for (const { kind } of [...KINDS].sort((a, b) => a.kind - b.kind)) {
  const spec = registry.kinds[kind];
  if (!spec) continue;
  const { content, required, tags } = spec;
  ourKinds[kind] = stripDescriptions({ content, required, tags });
}
const schemaOut = new URL('../src/lib/protocol/registry-schema.json', import.meta.url);
writeFileSync(
  schemaOut,
  JSON.stringify(
    {
      source: {
        url: 'https://github.com/nostr-protocol/registry-of-kinds',
        commit: commitOf(registryDir)
      },
      generic_tags: stripDescriptions(registry.generic_tags),
      kinds: ourKinds
    },
    null,
    1
  ) + '\n'
);
console.log(`${Object.keys(ourKinds).length} kind schemas written to ${schemaOut.pathname}`);
