/**
 * The rail icon of a relay host carries the unread dot while one of the
 * channels it stands for has a message you have not seen.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/svelte';

const state = vi.hoisted(() => ({ unread: /** @type {string[]} */ ([]), mentioned: '' }));
vi.mock('$lib/groups/joined-unread.svelte.js', () => ({
  channelUnread: (/** @type {any} */ pointer) => state.unread.includes(pointer?.id)
}));
vi.mock('$lib/groups/channel-mentions.svelte.js', () => ({
  hasUnreadChannelMention: (/** @type {string} */ id) => id === state.mentioned,
  useCommunityActivity: () => () => ({ mentioned: false, unread: false })
}));
vi.mock('$lib/concord/notifications.svelte.js', () => ({
  areaUnreadState: () => ({ unread: false, mentioned: false })
}));
vi.mock('$lib/groups/relay-information.svelte.js', () => ({
  useRelayInformation: () => () => null
}));
vi.mock('$lib/stores/user-profile.svelte', () => ({ useUserProfile: () => () => null }));

import RailEntryIcon from '../community/layout/RailEntryIcon.svelte';

const relay = 'wss://pyramid.example/';
const entry = {
  key: `relay:${relay}`,
  kind: 'relay',
  relay,
  rows: [
    { key: 'a', pointer: { id: 'tepp', relay } },
    { key: 'b', pointer: { id: 'other', relay } }
  ]
};
const show = () => render(RailEntryIcon, { props: { entry: /** @type {any} */ (entry) } });

describe('RailEntryIcon relay host', () => {
  it('shows nothing while every channel is read', () => {
    state.unread = [];
    state.mentioned = '';
    show();
    expect(screen.queryByTestId('concord-unread-dot')).toBeNull();
    expect(screen.queryByTestId('concord-mention-pill')).toBeNull();
  });

  it('shows the dot when one of its channels is unread', () => {
    state.unread = ['other'];
    state.mentioned = '';
    show();
    expect(screen.getByTestId('concord-unread-dot')).toBeTruthy();
  });

  it('shows the @ pill when one of its channels mentions you', () => {
    state.unread = [];
    state.mentioned = 'tepp';
    show();
    expect(screen.getByTestId('concord-mention-pill')).toBeTruthy();
  });
});
