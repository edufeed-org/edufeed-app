/** @vitest-environment node */
// The skills in .agents/skills are read by several agent harnesses. pi
// skips a skill whose frontmatter is not valid YAML without a word (Claude
// Code is more lenient), so a skill could be missing in one harness and
// nobody notices. These checks follow the Agent Skills rules pi enforces.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const SKILLS = join(ROOT, '.agents', 'skills');
const dirs = readdirSync(SKILLS, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);

/**
 * The frontmatter block as its lines, or null when there is none.
 * @param {string} dir
 * @returns {string[] | null}
 */
function frontmatter(dir) {
  const text = readFileSync(join(SKILLS, dir, 'SKILL.md'), 'utf8');
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  return match ? match[1].split('\n') : null;
}

/**
 * `key: value` lines of a flat frontmatter, values unquoted.
 * @param {string[]} lines
 */
function fields(lines) {
  /** @type {Record<string, { raw: string, value: string }>} */
  const out = {};
  for (const line of lines) {
    const m = line.match(/^([a-z-]+):\s?(.*)$/);
    if (!m) continue;
    const raw = m[2];
    const quoted = raw.match(/^"(.*)"$/) || raw.match(/^'(.*)'$/);
    out[m[1]] = { raw, value: quoted ? quoted[1] : raw };
  }
  return out;
}

describe('agent skills in .agents/skills', () => {
  it('exist', () => {
    expect(dirs.length).toBeGreaterThan(0);
  });

  it.each(dirs)('%s has a SKILL.md with frontmatter', (dir) => {
    expect(existsSync(join(SKILLS, dir, 'SKILL.md'))).toBe(true);
    expect(frontmatter(dir)).not.toBeNull();
  });

  it.each(dirs)('%s: name matches the folder and the naming rules', (dir) => {
    const { name } = fields(frontmatter(dir) ?? []);
    expect(name?.value).toBe(dir);
    expect(dir).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(dir.length).toBeLessThanOrEqual(64);
  });

  it.each(dirs)('%s: description is valid YAML and at most 1024 characters', (dir) => {
    const { description } = fields(frontmatter(dir) ?? []);
    expect(description?.value, 'description').toMatch(/\S/);
    expect(description.value.length).toBeLessThanOrEqual(1024);
    // An unquoted value may not contain ": " — YAML reads it as a nested
    // mapping and the whole frontmatter fails to parse. Quote such values.
    const unquoted = !/^["'].*["']$/.test(description.raw);
    if (unquoted) expect(description.raw, 'quote the description').not.toMatch(/: /);
  });
});
