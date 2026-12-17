/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isFestiveSeason } from '$lib/helpers/festive.js';

describe('isFestiveSeason', () => {
  it('is on from 1 December to 6 January, local time', () => {
    expect(isFestiveSeason(new Date(2026, 10, 30, 23, 59))).toBe(false);
    expect(isFestiveSeason(new Date(2026, 11, 1))).toBe(true);
    expect(isFestiveSeason(new Date(2026, 11, 24))).toBe(true);
    expect(isFestiveSeason(new Date(2027, 0, 6, 23, 59))).toBe(true);
    expect(isFestiveSeason(new Date(2027, 0, 7))).toBe(false);
    expect(isFestiveSeason(new Date(2027, 6, 1))).toBe(false);
  });
});

describe('GET /api/config — festive', () => {
  beforeEach(() => vi.resetModules());

  /** @param {Record<string, string>} env */
  async function configWith(env) {
    vi.doMock('$env/dynamic/private', () => ({ env }));
    const { GET } = await import('../../routes/api/config/+server.js');
    return GET().json();
  }

  it('is off unless FESTIVE_ENABLED is set', async () => {
    expect((await configWith({})).festive).toEqual({ enabled: false });
    vi.resetModules();
    expect((await configWith({ FESTIVE_ENABLED: 'true' })).festive).toEqual({ enabled: true });
  });
});
