/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const config = vi.hoisted(() => ({ blossom: { eligibleDomains: /** @type {string[]} */ ([]) } }));
vi.mock('$lib/stores/config.svelte.js', () => ({ runtimeConfig: config }));

import {
  hasDeploymentHandle,
  _resetDeploymentHandles
} from '$lib/stores/deployment-handles.svelte.js';

const MEMBER = 'a'.repeat(64);
const STRANGER = 'b'.repeat(64);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('hasDeploymentHandle', () => {
  /** @type {ReturnType<typeof vi.fn>} */
  let fetchMock;

  beforeEach(() => {
    _resetDeploymentHandles();
    config.blossom.eligibleDomains = ['edufeed.org', 'down.example'];
    fetchMock = vi.fn(async (url) => {
      if (String(url).includes('down.example')) throw new Error('unreachable');
      return { ok: true, json: async () => ({ names: { alice: MEMBER.toUpperCase() } }) };
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('knows the members of the deployment domains, and asks each domain once', async () => {
    expect(hasDeploymentHandle(MEMBER)).toBe(false);
    await settle();
    expect(hasDeploymentHandle(MEMBER)).toBe(true);
    expect(hasDeploymentHandle(STRANGER)).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith('https://edufeed.org/.well-known/nostr.json');
  });

  it('waits for the config before asking', async () => {
    config.blossom.eligibleDomains = [];
    expect(hasDeploymentHandle(MEMBER)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    config.blossom.eligibleDomains = ['edufeed.org'];
    hasDeploymentHandle(MEMBER);
    await settle();
    expect(hasDeploymentHandle(MEMBER)).toBe(true);
  });
});
