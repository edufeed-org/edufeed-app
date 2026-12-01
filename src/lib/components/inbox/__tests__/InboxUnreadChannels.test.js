/** @vitest-environment jsdom */
// The inbox's "unread in channels" section: one row per unread channel or
// community chat, each linking to the conversation's own place.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/svelte';

const COMMUNITY = 'c'.repeat(64);
const pointer = { id: 'redesign', relay: 'wss://groups.example/' };
const holders = vi.hoisted(() => ({ rows: /** @type {any[]} */ ([]), mentions: new Set() }));

vi.mock('$app/paths', () => ({ resolve: (/** @type {string} */ p) => p }));
vi.mock('$lib/groups/joined-unread.svelte.js', () => ({
  unreadConversations: () => holders.rows
}));
vi.mock('$lib/groups/channel-mentions.svelte.js', () => ({
  hasUnreadChannelMention: (/** @type {string} */ id) => holders.mentions.has(id)
}));
vi.mock('$lib/groups/channel-metadata.svelte.js', () => ({
  useChannelMetadata: () => () => ({
    byKey: { 'redesign@wss://groups.example/': { tags: [['name', 'Redesign']] } },
    failedRelays: []
  })
}));
vi.mock('$lib/stores/profile-map.svelte.js', () => ({
  useProfileMap: () => () => new Map([[COMMUNITY, { name: 'OER-Werkstatt' }]])
}));
vi.mock('$lib/helpers/pubkey.js', () => ({ hexToNpub: () => 'npub1community' }));

import InboxUnreadChannels from '../InboxUnreadChannels.svelte';

beforeEach(() => {
  holders.rows = [];
  holders.mentions = new Set();
});

describe('InboxUnreadChannels', () => {
  it('renders nothing while everything is read', () => {
    render(InboxUnreadChannels);
    expect(screen.queryByTestId('inbox-unread-channels')).toBeNull();
  });

  it('links a channel to its page and a community chat to the community chat view', () => {
    holders.rows = [
      { pointer, at: 200 },
      { chat: COMMUNITY, at: 100 }
    ];
    render(InboxUnreadChannels);
    const links = screen.getAllByRole('link');
    expect(links[0].textContent).toContain('Redesign');
    expect(links[0].getAttribute('href')).toContain('/groups/');
    expect(links[1].textContent).toContain('OER-Werkstatt');
    expect(links[1].getAttribute('href')).toBe('/c/npub1community?view=chat');
    expect(screen.getAllByTestId('concord-unread-dot')).toHaveLength(2);
  });

  it('shows the mention pill instead of the dot for a channel that mentions me', () => {
    holders.rows = [{ pointer, at: 200 }];
    holders.mentions = new Set(['redesign']);
    render(InboxUnreadChannels);
    expect(screen.getByTestId('concord-mention-pill')).toBeTruthy();
  });
});
