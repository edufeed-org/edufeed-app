/**
 * createDateRangeCalendarLoader: when a relay in the set answers date-range
 * queries (NIP-52), the visible window is read from it alone. Paging the
 * other relays as well cost 1.7 MB per page load and still stopped after the
 * newest 1000 events.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { of, lastValueFrom } from 'rxjs';
import { toArray } from 'rxjs/operators';

const NIP52 = 'wss://nip52.example';
const STANDARD = 'wss://standard.example';
/** @type {any[]} what the date-aware relay answers */
let nip52Answer;
/** @type {string[]} */
let paged;

vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  pool: {},
  eventStore: { add: vi.fn() }
}));
vi.mock('applesauce-loaders/loaders', async (importOriginal) => ({
  .../** @type {any} */ (await importOriginal()),
  createAddressLoader: vi.fn(() => vi.fn(() => of())),
  createEventLoader: vi.fn(() => vi.fn(() => of())),
  createUnifiedEventLoader: vi.fn(() => vi.fn(() => of()))
}));
vi.mock('../base.js', () => ({
  timedPool: vi.fn(() => of(...nip52Answer)),
  addressLoader: vi.fn(() => of()),
  eventLoader: vi.fn(() => of()),
  unifiedLoader: vi.fn(() => of()),
  fetchEvents: vi.fn(() => of())
}));
vi.mock('../backward-paginate.js', () => ({
  backwardPaginateRelay: vi.fn((/** @type {string} */ relay) => {
    paged.push(relay);
    return of();
  })
}));
vi.mock('$lib/helpers/relay-helper.js', async (importOriginal) => ({
  .../** @type {any} */ (await importOriginal()),
  getCalendarRelays: vi.fn(() => [STANDARD])
}));
vi.mock('$lib/services/relay-capabilities.js', () => ({
  partitionRelaysByNip52Support: vi.fn(async (/** @type {string[]} */ relays) => ({
    nip52Relays: relays.filter((r) => r.includes('nip52')),
    standardRelays: relays.filter((r) => !r.includes('nip52'))
  })),
  preWarmRelayCapabilitiesCache: vi.fn()
}));
vi.mock('$lib/services/curated-authors-service.svelte.js', () => ({
  getCuratedAuthors: vi.fn(() => null),
  applyCuratedFilter: vi.fn((/** @type {any} */ f) => f)
}));

const { createDateRangeCalendarLoader } = await import('../calendar.js');

const range = { rangeStart: 1000, rangeEnd: 2000 };
const event = { id: 'a', kind: 31923, created_at: 1, tags: [['start', '1500']] };
const run = (/** @type {string[]} */ relays) =>
  lastValueFrom(createDateRangeCalendarLoader(range, { relays })().pipe(toArray()));

describe('createDateRangeCalendarLoader with a date-aware relay', () => {
  beforeEach(() => {
    nip52Answer = [event];
    paged = [];
  });

  it('reads the window from the date-aware relay and does not page the others', async () => {
    expect(await run([STANDARD, NIP52])).toEqual([event]);
    expect(paged).toEqual([]);
  });

  it('pages the other relays when the date-aware relay answers nothing', async () => {
    nip52Answer = [];
    await run([STANDARD, NIP52]);
    expect(paged).toEqual([STANDARD]);
  });

  it('pages as before when no relay is date-aware', async () => {
    await run([STANDARD]);
    expect(paged).toEqual([STANDARD]);
  });
});
