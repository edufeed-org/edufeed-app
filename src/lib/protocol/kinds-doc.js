// Renders docs/protocol/kinds.md from the kind registry. Pure, so the
// registry test can check the committed file is current; written by
// scripts/generate-kinds-doc.mjs.
import { KINDS } from './kinds.js';

const STATUS_TEXT = {
  nip: 'Defined in a merged NIP',
  registered: 'Named in the upstream kind registry, defined outside the NIPs repo',
  draft: 'Defined by a spec outside the NIPs repo, not registered upstream',
  app: 'Defined only by this app'
};

/** @param {string} text */
const cell = (text) => text.replaceAll('|', '\\|');

/** @param {import('./kinds.js').KindEntry} entry */
function row(entry) {
  const notes = [entry.legacy ? 'legacy: read only' : '', entry.note ?? '']
    .filter(Boolean)
    .join('; ');
  return `| ${entry.kind} | ${cell(entry.name)} | ${cell(entry.spec)} | ${cell(notes)} |`;
}

/** @returns {string} */
export function renderKindsDoc() {
  const lines = [
    '# Event kinds',
    '',
    '<!-- Generated from src/lib/protocol/kinds.js by scripts/generate-kinds-doc.mjs. Do not edit. -->',
    '',
    'Every Nostr event kind edufeed-app reads or writes, grouped by where its',
    'definition lives. The registry and its tests are in `src/lib/protocol/`;',
    'where the app knowingly differs from a spec is in `deviations.md`.',
    ''
  ];
  for (const status of /** @type {const} */ (['nip', 'registered', 'draft', 'app'])) {
    const entries = KINDS.filter((e) => e.status === status);
    lines.push(`## ${STATUS_TEXT[status]} (${entries.length})`, '');
    lines.push('| Kind | Name | Spec | Notes |', '| --- | --- | --- | --- |');
    lines.push(...entries.map(row), '');
  }
  return lines.join('\n');
}
