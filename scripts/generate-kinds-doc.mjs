#!/usr/bin/env node
// Writes docs/protocol/kinds.md from src/lib/protocol/kinds.js.
// Run after changing the registry: node scripts/generate-kinds-doc.mjs
import { writeFileSync } from 'node:fs';
import { renderKindsDoc } from '../src/lib/protocol/kinds-doc.js';

const out = new URL('../docs/protocol/kinds.md', import.meta.url);
writeFileSync(out, renderKindsDoc());
console.log(`written ${out.pathname}`);
