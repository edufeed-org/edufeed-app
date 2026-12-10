/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { compile } from 'svelte/compiler';
import config from '../../../svelte.config.js';

describe('Content-Security-Policy', () => {
  const scriptSrc = config.kit?.csp?.directives?.['script-src'] ?? [];

  it('lets no inline or eval script run', () => {
    expect(scriptSrc).toContain('self');
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(scriptSrc).not.toContain('unsafe-eval');
  });

  it('nonces every inline script of app.html, or it would be blocked', () => {
    const html = readFileSync(new URL('../../app.html', import.meta.url), 'utf8');
    const inline = html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) ?? [];
    expect(inline.length).toBeGreaterThan(0);
    for (const tag of inline) expect(tag).toContain('nonce="%sveltekit.nonce%"');
  });

  it('allows the one inline handler Svelte renders on the server, and only that', () => {
    const { js } = compile('<img src="/a.png" alt="" onload={() => {}} />', {
      generate: 'server'
    });
    const handler = 'this.__e=event';
    // fails when a Svelte update changes the string: update the hash with it
    expect(js.code).toContain(`onload="${handler}"`);
    const hash = createHash('sha256').update(handler).digest('base64');
    expect(config.kit?.csp?.directives?.['script-src-attr']).toEqual([
      'unsafe-hashes',
      `sha256-${hash}`
    ]);
  });
});
