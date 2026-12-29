/** @vitest-environment jsdom */
import { describe, it, expect, vi } from 'vitest';
import { render, waitFor } from '@testing-library/svelte';
import { of, EMPTY } from 'rxjs';

const PK = 'a'.repeat(64);
const now = Math.floor(Date.now() / 1000);
const storeEvents = [
  {
    id: '1'.repeat(64),
    kind: 1111,
    pubkey: PK,
    created_at: now,
    content: 'Tolles Material!',
    tags: [['A', `30142:${'b'.repeat(64)}:res`]]
  },
  {
    id: '2'.repeat(64),
    kind: 7,
    pubkey: PK,
    created_at: now - 10,
    content: '+',
    tags: [
      ['e', 'c'.repeat(64)],
      ['k', '1']
    ]
  },
  // a wave: no content page, no row
  {
    id: '3'.repeat(64),
    kind: 7,
    pubkey: PK,
    created_at: now - 20,
    content: '👋',
    tags: [
      ['e', 'd'.repeat(64)],
      ['k', '0']
    ]
  }
];

vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  eventStore: { model: () => of(storeEvents) }
}));
vi.mock('$lib/loaders/base.js', () => ({ fetchEvents: vi.fn(() => EMPTY) }));
vi.mock('$lib/services/relay-service.svelte.js', () => ({
  getWriteRelays: vi.fn(async () => ['wss://w.example/'])
}));
vi.mock('$lib/components/shared/NostrIdentifier.svelte', async () => ({
  default: (await import('./__mocks__/IdentifierStub.svelte')).default
}));

const { default: DashboardActivity } = await import('../dashboard/DashboardActivity.svelte');
const { fetchEvents } = await import('$lib/loaders/base.js');

describe('DashboardActivity', () => {
  it('lists comments and reactions with their target, skips waves', async () => {
    const r = render(DashboardActivity, { props: { pubkey: PK } });
    const rows = r.getAllByTestId('activity-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Tolles Material!');
    expect(rows[0].querySelector('[data-identifier^="naddr1"]')).not.toBeNull();
    expect(rows[1].textContent).toContain('👍');
    expect(rows[1].querySelector('[data-identifier^="nevent1"]')).not.toBeNull();
    await waitFor(() =>
      expect(fetchEvents).toHaveBeenCalledWith(['wss://w.example/'], {
        kinds: [7, 17, 1111],
        authors: [PK],
        limit: 50
      })
    );
  });
});
