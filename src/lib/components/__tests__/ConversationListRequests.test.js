/**
 * ConversationList — the DM list must separate known senders from message
 * requests: known conversations render in the main list, stranger
 * conversations sit behind a collapsed "requests" toggle that shows a count,
 * and blocking a request sender goes through the mute-list store.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/svelte';

vi.mock('$lib/paraglide/messages', () =>
  Object.fromEntries(
    [
      'dm_title',
      'dm_new_message',
      'dm_no_conversations',
      'dm_loading_messages',
      'dm_unlocking',
      'dm_self_note',
      'dm_legacy_badge',
      'dm_legacy_insecure_banner',
      'dm_requests_title',
      'dm_requests_hint',
      'dm_requests_folded',
      'inbox_stranger_notifications_show',
      'inbox_stranger_notifications_hide',
      'dm_block_sender',
      'dm_block_failed',
      'dm_preview_image',
      'dm_preview_file',
      'profile_avatar_alt',
      'profile_avatar_fallback',
      'inbox_mark_read',
      'official_badge_label',
      'official_badge_title'
    ].map((k) => [k, () => k])
  )
);

const SELF = 'a'.repeat(64);
const FRIEND = 'b'.repeat(64);
const STRANGER = 'c'.repeat(64);
const SPAMMER = 'd'.repeat(64);

vi.mock('$lib/stores/accounts.svelte', () => ({
  useActiveUser: () => () => ({ pubkey: SELF })
}));

const configState = vi.hoisted(() => ({ adminPubkeys: /** @type {string[]} */ ([]) }));
vi.mock('$lib/stores/config.svelte.js', () => ({
  runtimeConfig: {
    get membership() {
      return { adminPubkeys: configState.adminPubkeys };
    },
    get appName() {
      return 'Edufeed';
    }
  }
}));

vi.mock('$lib/stores/profile-map.svelte.js', () => ({
  useProfileMap: () => () => new Map()
}));

const mockDmService = vi.hoisted(() => ({
  known: /** @type {any[]} */ ([]),
  requests: /** @type {any[]} */ ([])
}));
vi.mock('$lib/services/dm-service.svelte.js', () => ({
  getListedDmConversations: () => mockDmService.known,
  getDmRequestConversations: () => mockDmService.requests,
  hasInitialDmsLoaded: () => true,
  isUnlockingDms: () => false,
  getLockedCount: () => 0,
  isDmConversationUnread: () => false,
  markConversationAsRead: vi.fn(),
  getUnlockFailureCount: () => 0,
  isRetryingUnlocks: () => false,
  retryFailedUnlocks: vi.fn()
}));

const mockMuteUser = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
// STRANGER is someone the network vouches for; SPAMMER nobody does.
vi.mock('$lib/stores/network-trust.svelte.js', () => ({
  isInNetwork: (/** @type {string} */ pk) => pk === 'c'.repeat(64)
}));
vi.mock('$lib/stores/trust-scores.svelte.js', () => ({
  useTrustScores: () => () => new Map()
}));
vi.mock('$lib/stores/mute-list.svelte.js', () => ({
  muteUser: mockMuteUser
}));

const ConversationList = (await import('$lib/components/dm/ConversationList.svelte')).default;

/** @param {string} peer @param {number} ts */
function conv(peer, ts = 1000) {
  return {
    id: `${SELF}:${peer}`,
    participants: [SELF, peer],
    lastMessage: { pubkey: peer, content: `hello from ${peer.slice(0, 4)}`, created_at: ts }
  };
}

const baseProps = { onSelectConversation: vi.fn(), onNewMessage: vi.fn() };

beforeEach(() => {
  mockDmService.known = [];
  mockDmService.requests = [];
  mockMuteUser.mockClear();
  configState.adminPubkeys = [];
});

describe('ConversationList official senders', () => {
  it('badges a conversation with a configured platform account as official', () => {
    configState.adminPubkeys = [FRIEND];
    mockDmService.known = [conv(FRIEND)];
    const { getByText } = render(ConversationList, { props: baseProps });
    expect(getByText('official_badge_label')).toBeTruthy();
  });

  it('shows no official badge for an ordinary peer', () => {
    mockDmService.known = [conv(FRIEND)];
    const { queryByText } = render(ConversationList, { props: baseProps });
    expect(queryByText('official_badge_label')).toBeNull();
  });
});

describe('ConversationList requests split', () => {
  it('renders known conversations without a requests toggle when there are no requests', () => {
    mockDmService.known = [conv(FRIEND)];
    const { queryByText, getByText } = render(ConversationList, { props: baseProps });
    expect(getByText(/hello from bbbb/)).toBeTruthy();
    expect(queryByText(/dm_requests_title/)).toBeNull();
  });

  it('hides request conversations behind a collapsed toggle with a count', async () => {
    mockDmService.known = [conv(FRIEND)];
    mockDmService.requests = [conv(STRANGER)];
    const { getByText, queryByText } = render(ConversationList, { props: baseProps });

    const toggle = getByText(/dm_requests_title \(1\)/);
    expect(queryByText(/hello from cccc/)).toBeNull();

    await fireEvent.click(toggle);
    expect(getByText(/hello from cccc/)).toBeTruthy();
  });

  it('folds requests nobody vouches for into one line, shown on click', async () => {
    mockDmService.requests = [conv(STRANGER), conv(SPAMMER)];
    const { getByText, queryByText } = render(ConversationList, { props: baseProps });

    await fireEvent.click(getByText(/dm_requests_title \(1\)/));
    expect(getByText(/hello from cccc/)).toBeTruthy();
    expect(queryByText(/hello from dddd/)).toBeNull();
    expect(getByText(/dm_requests_folded/)).toBeTruthy();

    await fireEvent.click(getByText('inbox_stranger_notifications_show'));
    expect(getByText(/hello from dddd/)).toBeTruthy();
  });

  it('shows no zero count when every request is folded', () => {
    mockDmService.requests = [conv(SPAMMER)];
    const { getByText, queryByText } = render(ConversationList, { props: baseProps });
    expect(getByText('dm_requests_title')).toBeTruthy();
    expect(queryByText(/\(0\)/)).toBeNull();
  });

  it('blocks a request sender via the mute-list store', async () => {
    mockDmService.requests = [conv(STRANGER)];
    const { getByText, getByTitle } = render(ConversationList, { props: baseProps });

    await fireEvent.click(getByText(/dm_requests_title \(1\)/));
    await fireEvent.click(getByTitle('dm_block_sender'));

    expect(mockMuteUser).toHaveBeenCalledWith(STRANGER);
  });

  it('shows the empty state only when both lists are empty', () => {
    mockDmService.requests = [conv(STRANGER)];
    const { queryByText } = render(ConversationList, { props: baseProps });
    expect(queryByText('dm_no_conversations')).toBeNull();
  });
});
