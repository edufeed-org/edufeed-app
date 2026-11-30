/**
 * GroupChat — admin roster capture + management entry points (Task 6).
 *
 * Exercises the header seams Tasks 7-8 build on: the member-count span
 * becomes a clickable "group-members-open" button, and an admin-only
 * "group-settings-open" gear appears when the active user's pubkey is in
 * the group's kind 39001 admin roster.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools';

const gotoMock = vi.hoisted(() => vi.fn());

const ADMIN_SK = generateSecretKey();
const NON_ADMIN_SK = generateSecretKey();
const RELAY_SK = generateSecretKey();
const ADMIN_PUBKEY = getPublicKey(ADMIN_SK);
const NON_ADMIN_PUBKEY = getPublicKey(NON_ADMIN_SK);
const GROUP_RELAY = 'wss://groups.example.com/';

/** @param {any} template @param {Uint8Array} sk */
function signWith(template, sk) {
  return finalizeEvent({ content: '', tags: [], created_at: 1700000000, ...template }, sk);
}

const metadataEvent = signWith(
  {
    kind: 39000,
    tags: [
      ['d', 'beechat'],
      ['name', 'Bee Chat']
    ]
  },
  RELAY_SK
);
// Only ADMIN_PUBKEY is in the 39001 roster — NON_ADMIN_PUBKEY is a plain member.
const adminsEvent = signWith(
  {
    kind: 39001,
    tags: [
      ['d', 'beechat'],
      ['p', ADMIN_PUBKEY, 'admin']
    ]
  },
  RELAY_SK
);
const membersEvent = signWith(
  {
    kind: 39002,
    tags: [
      ['d', 'beechat'],
      ['p', ADMIN_PUBKEY],
      ['p', NON_ADMIN_PUBKEY]
    ]
  },
  RELAY_SK
);
// Empty roster — reproduces I2: a relay that hasn't materialised 39002 yet
// (or genuinely has zero members) must still let an admin open the modal.
const emptyMembersEvent = signWith({ kind: 39002, tags: [['d', 'beechat']] }, RELAY_SK);

/** @type {{pubkey: string, signer: any} | null} */
let currentUser = null;
// Overridable per test so the roster fixture can vary (I2 empty-39002 case).
let currentMembersEvent = membersEvent;
// Overridable too: the publisher-only 39001 case (issue d3fb4d60).
let currentAdminsEvent = adminsEvent;

vi.mock('$lib/stores/nostr-infrastructure.svelte', async () => {
  const { EventStore } = await import('applesauce-core');
  await import('applesauce-common'); // registers models, same as the real module
  const { of: rxOf, NEVER: rxNever } = await import('rxjs');
  const eventStore = new EventStore();
  // Cross-realm Uint8Array check fails under jsdom for the default verifier;
  // fixtures are really signed above, so skip re-verification here.
  eventStore.verifyEvent = () => true;
  const pool = {
    relay: () => ({
      request: () => rxOf(metadataEvent, currentAdminsEvent, currentMembersEvent),
      subscription: () => rxNever,
      publish: vi.fn().mockResolvedValue({ ok: true }),
      authenticate: vi.fn().mockResolvedValue({ ok: true }),
      information$: rxOf({
        limitation: {},
        supported_nips: [1, 29],
        software: '',
        version: ''
      })
    }),
    group: () => ({ request: () => rxOf() })
  };
  return { eventStore, pool };
});

vi.mock('$lib/stores/accounts.svelte', () => ({
  useActiveUser: () => () => currentUser,
  // Only reached by useJoinedCommunikeyEvents' underlying
  // useJoinedCommunitiesList hook (mounted at GroupChat init for the
  // post-delete cascade). No community is joined in this fixture, so
  // getAccountForPubkey is never actually called.
  manager: {
    active: null,
    active$: { subscribe: () => ({ unsubscribe: () => {} }) },
    getAccountForPubkey: () => undefined
  }
}));
vi.mock('$lib/stores/profile-map.svelte.js', () => ({
  useProfileMap: () => () => new Map()
}));
vi.mock('$lib/agents/agent-records.svelte.js', () => ({
  useAgentRecords: () => () => new Map()
}));
vi.mock('$lib/agents/agent-presence.svelte.js', () => ({
  useAgentPresence: () => () => new Map()
}));
vi.mock('$lib/helpers/toast', () => ({ showToast: vi.fn() }));
vi.mock('$app/paths', () => ({ resolve: (/** @type {string} */ path) => path }));
vi.mock('$app/navigation', () => ({ goto: gotoMock }));
vi.mock('$lib/services/publish-service.js', () => ({ publishEventOptimistic: vi.fn() }));
// The sheet's own form/publish behavior is covered by GroupSettingsSheet.test.js;
// here we only need to drive its onClose/onDeleted callbacks directly.
vi.mock(
  '$lib/components/groups/GroupSettingsSheet.svelte',
  () => import('./fixtures/GroupSettingsSheetStub.svelte')
);
vi.mock('$lib/helpers/message-utils.js', async () => {
  const actual = /** @type {any} */ (await vi.importActual('$lib/helpers/message-utils.js'));
  return { ...actual, formatMessageTimestamp: () => '12:00' };
});

function Stub() {}
vi.mock(
  '$lib/components/shared/NostrContentRenderer.svelte',
  () => import('./fixtures/NostrContentStub.svelte')
);
vi.mock('$lib/components/shared/LinkPreviewList.svelte', () => ({ default: Stub }));
vi.mock('$lib/components/shared/ProfileAvatar.svelte', () => ({ default: Stub }));
vi.mock('$lib/components/icons', () => ({
  ReplyIcon: Stub,
  PeopleIcon: Stub,
  PollIcon: Stub,
  SmilePlusIcon: Stub,
  MoreIcon: Stub,
  SettingsIcon: Stub,
  ChevronLeftIcon: Stub
}));
vi.mock(
  '$lib/components/reactions/ReactionChips.svelte',
  () => import('./fixtures/ReactionChipsStub.svelte')
);

vi.mock('$lib/paraglide/messages', () => ({
  groups_settings_title: () => 'Group settings',
  chat_copy_message_link: () => 'chat_copy_message_link',
  chat_jump_to_bottom: () => 'chat_jump_to_bottom',
  chat_emoji_button: () => 'chat_emoji_button',
  chat_new_messages: () => 'chat_new_messages',
  chat_message_link_copied: () => 'chat_message_link_copied',
  groups_copy_link: () => 'groups_copy_link',
  groups_mute_channel: () => 'groups_mute_channel',
  groups_unmute_channel: () => 'groups_unmute_channel',
  groups_link_copied: () => 'groups_link_copied',
  chat_thread_collapse: () => 'chat_thread_collapse',
  chat_thread_expand: () => 'chat_thread_expand',
  common_cancel: () => 'common_cancel',
  community_join_pending: () => 'community_join_pending',
  community_join_request: () => 'community_join_request',
  disclosure_invited: () => 'disclosure_invited',
  groups_composer_join_note: () => 'groups_composer_join_note',
  groups_join_already: () => 'groups_join_already',
  groups_join_required: () => 'groups_join_required',
  groups_list_add: () => 'groups_list_add',
  groups_list_add_hint: () => 'groups_list_add_hint',
  groups_list_added: () => 'groups_list_added',
  groups_list_remove: () => 'groups_list_remove',
  groups_list_removed: () => 'groups_list_removed',
  groups_list_update_failed: () => 'groups_list_update_failed',
  groups_message_delete: () => 'groups_message_delete',
  groups_message_delete_confirm_action: () => 'groups_message_delete_confirm_action',
  groups_message_delete_confirm_body: () => 'groups_message_delete_confirm_body',
  groups_message_delete_confirm_title: () => 'groups_message_delete_confirm_title',
  groups_message_delete_failed: () => 'groups_message_delete_failed',
  groups_more_menu: () => 'groups_more_menu',
  groups_meeting_schedule: () => 'groups_meeting_schedule',
  groups_react_failed: () => 'groups_react_failed',
  groups_restricted_note: () => 'groups_restricted_note',
  webxdc_apps_share_failed: () => 'webxdc_apps_share_failed',
  webxdc_export_as_article: () => 'webxdc_export_as_article',
  webxdc_export_as_wiki: () => 'webxdc_export_as_wiki',
  webxdc_export_cancel: () => 'webxdc_export_cancel',
  webxdc_export_title: () => 'webxdc_export_title',
  webxdc_export_too_large: () => 'webxdc_export_too_large',
  groups_join: () => 'Join',
  groups_leave_channel: () => 'groups_leave_channel',
  groups_leave_confirm_title: () => 'groups_leave_confirm_title',
  groups_leave_confirm_body_open: () => 'groups_leave_confirm_body_open',
  groups_leave_confirm_body_closed: () => 'groups_leave_confirm_body_closed',
  groups_leave_community: () => 'groups_leave_community',
  groups_leave_community_confirm_title: () => 'groups_leave_community_confirm_title',
  groups_leave_community_confirm_body: () => 'groups_leave_community_confirm_body',
  groups_breadcrumb_channels: () => 'groups_breadcrumb_channels',
  groups_breadcrumb_channels_aria: () => 'groups_breadcrumb_channels_aria',
  chat_attach_file: () => 'Attach file',
  chat_attach_error_too_large: () => 'File is too large',
  chat_attach_error_upload_failed: () => 'Upload failed. Please try again.',
  groups_join_sent: () => 'Join request sent',
  groups_join_joined: () => 'You joined the channel',
  common_login: () => 'Log in',
  groups_list_remove_hint: () => 'groups_list_remove_hint',
  groups_call_start_login: () => 'Log in to start a call',
  groups_call_you_are_in: () => "You're in the call",
  groups_leave_sent: () => 'Leave request sent',
  groups_join_failed: () => 'Request failed',
  groups_send_failed: () => 'Message could not be sent',
  groups_auth_required: () => 'auth required',
  groups_reply: () => 'Reply',
  groups_input_placeholder: (/** @type {{ name: string }} */ { name }) => `Message ${name}`,
  groups_badge_members_only: () => 'Members only',
  groups_badge_invite_only: () => 'Invite only',
  groups_badge_auth_required: () => 'Sign-in required',
  groups_badge_nip29: () => 'NIP-29',
  disclosure_world: () => 'Anyone on the network can read along — even without an account.',
  disclosure_members: (/** @type {{ count: number }} */ { count }) =>
    `Readable by all ${count} members.`,
  chat_thread_title: () => 'Thread',
  chat_thread_close: () => 'Close thread',
  chat_thread_reply_one: () => '1 reply',
  chat_thread_reply_many: (/** @type {{ count: number }} */ { count }) => `${count} replies`,
  chat_thread_reply_placeholder: () => 'Reply in thread',
  webxdc_apps_button: () => 'Apps',
  groups_poll_button: () => 'Create poll'
}));

const { default: GroupChat } = await import('$lib/components/groups/GroupChat.svelte');

const pointer = { relay: GROUP_RELAY, id: 'beechat' };

describe('GroupChat admin roster + management entry points', () => {
  beforeEach(() => {
    currentUser = null;
    currentMembersEvent = membersEvent;
    currentAdminsEvent = adminsEvent;
    gotoMock.mockClear();
  });

  it('renders the members-open button for an admin even with an empty 39002 roster', async () => {
    currentMembersEvent = emptyMembersEvent;
    currentUser = { pubkey: ADMIN_PUBKEY, signer: {} };
    render(GroupChat, { props: { pointer } });

    await screen.findByTestId('group-settings-open'); // waits for the roster effect to settle
    const button = await screen.findByTestId('group-members-open');
    expect(button.tagName).toBe('BUTTON');
  });

  it('exposes a members-open button showing the member count', async () => {
    currentUser = { pubkey: NON_ADMIN_PUBKEY, signer: {} };
    render(GroupChat, { props: { pointer } });

    const button = await screen.findByTestId('group-members-open');
    expect(button.tagName).toBe('BUTTON');
    expect(button.textContent).toContain('2');
  });

  it('shows the settings gear only when the active user is a group admin', async () => {
    currentUser = { pubkey: ADMIN_PUBKEY, signer: {} };
    render(GroupChat, { props: { pointer } });

    await screen.findByTestId('group-members-open');
    expect(await screen.findByTestId('group-settings-open')).toBeTruthy();
  });

  it('hides the settings gear for a non-admin member', async () => {
    currentUser = { pubkey: NON_ADMIN_PUBKEY, signer: {} };
    render(GroupChat, { props: { pointer } });

    await screen.findByTestId('group-members-open');
    expect(screen.queryByTestId('group-settings-open')).toBeNull();
  });

  it('hides the settings gear for a publisher-only 39001 entry (issue d3fb4d60)', async () => {
    // NIP-29 files every role holder under 39001; only a moderation role
    // (roles.js) is admin authority — the relay refuses a publisher's 9002.
    currentAdminsEvent = signWith(
      {
        kind: 39001,
        tags: [
          ['d', 'beechat'],
          ['p', ADMIN_PUBKEY, 'admin'],
          ['p', NON_ADMIN_PUBKEY, 'publisher']
        ]
      },
      RELAY_SK
    );
    currentUser = { pubkey: NON_ADMIN_PUBKEY, signer: {} };
    render(GroupChat, { props: { pointer } });

    await screen.findByTestId('group-members-open');
    expect(screen.queryByTestId('group-settings-open')).toBeNull();
  });

  it('hides the settings gear when logged out', async () => {
    currentUser = null;
    render(GroupChat, { props: { pointer } });

    await screen.findByTestId('group-members-open');
    expect(screen.queryByTestId('group-settings-open')).toBeNull();
  });

  // Regression for the reviewer finding on Task 8: a rejecting kind-10009
  // mirror must not swallow the rest of the post-delete cascade — the group
  // is already gone on the relay by the time onDeleted fires, so every step
  // after it (detach loop, navigation) is best-effort and must still run.
  it('continues the post-delete cascade past a rejecting 10009 removal', async () => {
    // No signEvent on this signer: updateGroupsList's `await
    // user.signer.signEvent(...)` throws, exercising the catch path.
    currentUser = { pubkey: ADMIN_PUBKEY, signer: {} };
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(GroupChat, { props: { pointer } });

    await fireEvent.click(await screen.findByTestId('group-settings-open'));
    await fireEvent.click(await screen.findByTestId('stub-settings-trigger-deleted'));

    // The removal now runs through the shared community-teardown helper, so
    // assert the failure is logged without pinning the caller prefix.
    await waitFor(() =>
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('10009 removal failed'),
        expect.anything()
      )
    );
    // The cascade must reach navigation despite the 10009 failure above.
    await waitFor(() => expect(gotoMock).toHaveBeenCalledWith('/'));

    errorSpy.mockRestore();
  });
});
