/**
 * CommunityProfileHero — closed-community handling (Plan 4 / Task 2) and the
 * moderated-community join lane (Plan 4 / Task 4).
 *
 * A closed community (concord pointer tag, no membership pointer) shows the
 * "Closed" badge + an invitation-only hint and MUST NOT render the
 * join/leave button — the kind-30000 follow join is meaningless there.
 * Open communities (no pointers) keep today's Join button behavior.
 *
 * A moderated community (membership pointer) runs an INDEPENDENT roster-based
 * join lane beside the kind-30000 follow button: a "Mitglied" badge for
 * roster members, and — for non-members — either the existing
 * application-form button (unchanged) or a bare-9021 join button plus an
 * always-available invite-code redeem affordance.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { channelKey } from '$lib/groups/community-pointer.js';

vi.mock('$lib/paraglide/messages', () => ({
  communikey_header_join_button: () => 'Follow Community',
  communikey_header_joined_badge: () => 'Following',
  community_request_join: () => 'Apply to Join',
  community_members_count: (/** @type {{count: number}} */ { count }) => `${count} members`,
  community_profile_hero_more: () => 'more',
  community_type_closed_title: () => 'Closed',
  community_hero_closed_hint: () => 'Invitation only',
  community_join_group: () => 'Join',
  community_join_request: () => 'Request to join',
  community_join_pending: () => 'Request sent — waiting for approval.',
  community_join_member: () => 'Member',
  community_member_follow_button: () => 'Add to my communities',
  community_member_follow_hint: () => 'You are a member. Following lists it.',
  community_member_follow_done: () => 'Added to your communities',
  community_join_invite_toggle: () => 'Redeem invite code',
  community_join_invite_placeholder: () => 'Code',
  community_join_invite_lead: () => 'Enter the invite code.',
  common_cancel: () => 'Cancel',
  community_join_invite_submit: () => 'Redeem',
  community_join_invite_login_hint: () => 'Sign in to redeem the invite.',
  community_join_invite_login_button: () => 'Sign in or create an account',
  community_join_refused: () => 'The relay declined this join request.',
  community_join_failed: (/** @type {{reason: string}} */ { reason }) => `Join failed: ${reason}`,
  profile_image_license_picture: () => 'Profilbild',
  profile_image_license_banner: () => 'Banner'
}));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
// A real (if minimal) store contract instead of the previous no-op stub: the
// ?join= prefill effect (Task A6) reads $page.url.searchParams on mount, so
// tests need a subscribe that actually delivers a value. Tests that care set
// pageUrlHolder.url before render(); everything else gets the plain default.
const pageUrlHolder = vi.hoisted(() => ({ url: new URL('http://localhost/c/test') }));
vi.mock('$app/stores', () => ({
  page: {
    subscribe: (/** @type {(value: any) => void} */ fn) => {
      fn({ url: pageUrlHolder.url, data: {} });
      return () => {};
    }
  }
}));
vi.mock('$lib/helpers/toast', () => ({ showToast: vi.fn() }));
const modalStoreMock = vi.hoisted(() => ({ openModal: vi.fn() }));
vi.mock('$lib/stores/modal.svelte.js', () => ({ modalStore: modalStoreMock }));

const holders = vi.hoisted(() => ({
  joined: false,
  activeUser: /** @type {any} */ (null),
  rosterPointer: /** @type {any} */ (null),
  isMember: false,
  isRosterLoading: false,
  refresh: vi.fn(),
  metadataByKey: /** @type {Record<string, any>} */ ({})
}));
vi.mock('$lib/stores/joined-communities-list.svelte.js', () => ({
  useCommunityMembership: () => () => holders.joined
}));
vi.mock('$lib/helpers/community', () => ({ joinCommunity: vi.fn() }));
vi.mock('$lib/stores/accounts.svelte', () => ({
  useActiveUser: () => () => holders.activeUser
}));
vi.mock('$lib/groups/root-roster.svelte.js', () => ({
  useRootRoster: () => () => ({
    pointer: holders.rosterPointer,
    refresh: holders.refresh,
    members: new Set(),
    admins: [],
    isLoading: holders.isRosterLoading,
    isMember: () => holders.isMember,
    rolesOf: () => []
  })
}));
vi.mock('$lib/groups/channel-metadata.svelte.js', () => ({
  useChannelMetadata: () => () => ({ byKey: holders.metadataByKey, failedRelays: [] })
}));
vi.mock('$lib/groups/join-community-group.js', () => ({
  joinCommunityGroup: vi.fn()
}));

const formRefHolder = vi.hoisted(() => ({ value: /** @type {string | null} */ (null) }));
vi.mock('svelte', async (importOriginal) => {
  const actual = /** @type {Record<string, any>} */ (await importOriginal());
  return {
    ...actual,
    getContext: (/** @type {string} */ key) =>
      key === 'communityWideFormRef' ? () => formRefHolder.value : undefined
  };
});

// Kind-1063 lookups for the license row under the hero (issue 1ff3b524).
const licenseHolders = vi.hoisted(() => ({
  /** @type {Record<string, {event: any, status: string}>} */ byHash: {}
}));
vi.mock('$lib/stores/image-license.svelte.js', () => ({
  useLicenseStatus: (/** @type {() => string | null} */ getHash) => () => {
    const hash = getHash();
    if (!hash) return { event: null, status: 'missing' };
    return licenseHolders.byHash[hash] ?? { event: null, status: 'missing' };
  }
}));

vi.mock('$lib/components/shared/ProfileAvatar.svelte', () => ({ default: function Stub() {} }));
vi.mock('../../shared/ImageWithFallback.svelte', () => ({ default: function Stub() {} }));

import CommunityProfileHero from '$lib/components/community/views/CommunityProfileHero.svelte';
import { joinCommunityGroup } from '$lib/groups/join-community-group.js';
import { showToast } from '$lib/helpers/toast';

const OPEN_EVENT = { kind: 10222, tags: [] };
const CLOSED_EVENT = {
  kind: 10222,
  tags: [['concord', 'a'.repeat(64), 'wss://concord.example.org']]
};

const ROOT_ID = 'root123abcdef456';
const ROOT_RELAY = 'wss://groups.example';
const MODERATED_EVENT = {
  kind: 10222,
  tags: [['membership', ROOT_ID, ROOT_RELAY]]
};
const ROOT_POINTER = { id: ROOT_ID, relay: ROOT_RELAY };

const PROFILE_EVENT = { content: JSON.stringify({ name: 'Test Community' }) };
const USER = { pubkey: 'b'.repeat(64), signer: {} };

function renderModerated(/** @type {any} */ extraProps = {}) {
  return render(CommunityProfileHero, {
    props: {
      communityId: 'x'.repeat(64),
      communikeyEvent: MODERATED_EVENT,
      profileEvent: PROFILE_EVENT,
      onNavigateToAbout: vi.fn(),
      onMembersClick: vi.fn(),
      ...extraProps
    }
  });
}

describe('CommunityProfileHero — community type', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    holders.joined = false;
    holders.activeUser = null;
    holders.rosterPointer = null;
    holders.isMember = false;
    holders.metadataByKey = {};
    formRefHolder.value = null;
  });

  it('closed: renders the Closed badge and hint, no Join button', () => {
    render(CommunityProfileHero, {
      props: {
        communityId: 'x'.repeat(64),
        communikeyEvent: CLOSED_EVENT,
        profileEvent: PROFILE_EVENT,
        onNavigateToAbout: vi.fn(),
        onMembersClick: vi.fn()
      }
    });

    expect(screen.getAllByText('Closed').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Invitation only').length).toBeGreaterThan(0);
    expect(screen.queryByText('Follow Community')).toBeNull();
    expect(screen.queryByText('Apply to Join')).toBeNull();
  });

  it('open: renders the Join button, no Closed badge', () => {
    render(CommunityProfileHero, {
      props: {
        communityId: 'x'.repeat(64),
        communikeyEvent: OPEN_EVENT,
        profileEvent: PROFILE_EVENT,
        onNavigateToAbout: vi.fn(),
        onMembersClick: vi.fn()
      }
    });

    expect(screen.getAllByText('Follow Community').length).toBeGreaterThan(0);
    expect(screen.queryByText('Closed')).toBeNull();
    expect(screen.queryByText('Invitation only')).toBeNull();
  });

  it('open: following toasts "Follow Community ✓"', async () => {
    const { joinCommunity } = await import('$lib/helpers/community');
    /** @type {any} */ (joinCommunity).mockResolvedValue({ success: true });
    render(CommunityProfileHero, {
      props: {
        communityId: 'x'.repeat(64),
        communikeyEvent: OPEN_EVENT,
        profileEvent: PROFILE_EVENT,
        onNavigateToAbout: vi.fn(),
        onMembersClick: vi.fn()
      }
    });
    await fireEvent.click(screen.getByText('Follow Community'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Follow Community ✓', 'success'));
  });
});

const ROOT_KEY = /** @type {string} */ (channelKey(ROOT_POINTER));
const OPEN_ROOT_METADATA = { kind: 39000, tags: [['d', ROOT_ID]] };

describe('CommunityProfileHero — moderated join lane', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    holders.joined = false;
    holders.activeUser = USER;
    holders.rosterPointer = ROOT_POINTER;
    holders.isMember = false;
    holders.isRosterLoading = false;
    // Default: root 39000 has already arrived and is NOT closed — most tests
    // below exercise the non-loading, non-closed steady state. Tests for the
    // loading/unloaded/closed edges override this explicitly.
    holders.metadataByKey = { [ROOT_KEY]: OPEN_ROOT_METADATA };
    formRefHolder.value = null;
    pageUrlHolder.url = new URL('http://localhost/c/test');
  });

  it('roster member: shows the Member badge, no join affordances', () => {
    holders.isMember = true;
    renderModerated();

    expect(screen.getAllByText('Member').length).toBeGreaterThan(0);
    expect(screen.queryByText('Join')).toBeNull();
    expect(screen.queryByText('Redeem invite code')).toBeNull();
  });

  // QA C8 (2026-10-02): a member saw "Mitglied" AND the primary "Community
  // folgen" — reading as if they were not in yet. Membership = the NIP-29
  // root roster (channel access); following = the kind-30000 `communities`
  // set (the community in the user's own list). They stay independent; the
  // header just says each once.
  it('member who also follows: only the Member badge, no follow button or Following badge', () => {
    holders.isMember = true;
    holders.joined = true;
    renderModerated();

    expect(screen.getAllByText('Member').length).toBe(1);
    expect(screen.queryByText('Following')).toBeNull();
    expect(screen.queryByText('Follow Community')).toBeNull();
    expect(screen.queryByTestId('member-follow-button')).toBeNull();
  });

  it('member who does not follow: Member badge plus a secondary, clearly worded add action', async () => {
    holders.isMember = true;
    holders.joined = false;
    const { joinCommunity } = await import('$lib/helpers/community');
    /** @type {any} */ (joinCommunity).mockResolvedValue({ success: true });
    renderModerated();

    expect(screen.queryByText('Follow Community')).toBeNull();
    const add = screen.getByTestId('member-follow-button');
    expect(add.textContent?.trim()).toBe('Add to my communities');
    expect(add.getAttribute('title')).toBe('You are a member. Following lists it.');
    expect(add.className).not.toContain('btn-primary');
    expect(add.className).toContain('btn-sm');
    // Nothing is published on render — only the click follows.
    expect(joinCommunity).not.toHaveBeenCalled();
    await fireEvent.click(add);
    expect(joinCommunity).toHaveBeenCalledTimes(1);
    // The toast says what the button said, not "Follow Community ✓".
    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('Added to your communities', 'success')
    );
  });

  it('non-member who follows keeps the Following badge beside the join lane', () => {
    holders.joined = true;
    renderModerated();

    expect(screen.getAllByText('Following').length).toBe(1);
    expect(screen.queryByText('Member')).toBeNull();
    expect(screen.getAllByText('Join').length).toBeGreaterThan(0);
  });

  it('non-member who does not follow: Join is the primary action, follow is secondary', () => {
    renderModerated();

    const join = screen.getByTestId('join-request-button');
    expect(join.className).toContain('btn-primary');
    const follow = screen.getByText('Follow Community').closest('button');
    expect(follow?.className).not.toContain('btn-primary');
  });

  // The application-form join path is gone (YAGNI, 2026-08-18):
  // useCommunityAccess returns no form ref for moderated communities, and
  // the moderated lane no longer defers to one — even a stale context value
  // (e.g. mid-flight state) must not suppress the invite-code affordance.
  it('non-member with a (stale) form ref: the moderated join lane renders anyway', () => {
    formRefHolder.value = '30168:' + 'c'.repeat(64) + ':membership';
    renderModerated();

    expect(screen.getAllByText('Join').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Redeem invite code').length).toBeGreaterThan(0);
  });

  it('non-member, no application ref, root group not closed: shows the group Join button', () => {
    renderModerated();

    expect(screen.getAllByText('Join').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Redeem invite code').length).toBeGreaterThan(0);
  });

  // A closed root STORES bare 9021s (verified live on groups.0xchat.com) and
  // they land in the admins' Beitrittsanfragen queue — so the request button
  // stays, with request-for-approval wording instead of instant "Join".
  it('non-member, root group closed: offers "Request to join" instead of instant Join', () => {
    holders.metadataByKey = {
      [ROOT_KEY]: { kind: 39000, tags: [['d', ROOT_ID], ['closed']] }
    };
    renderModerated();

    expect(screen.getAllByText('Request to join').length).toBeGreaterThan(0);
    expect(screen.queryByText('Join')).toBeNull();
    expect(screen.getAllByText('Redeem invite code').length).toBeGreaterThan(0);
  });

  it('root 39000 not yet loaded (empty byKey): counts as closed — request wording, no instant Join', () => {
    holders.metadataByKey = {};
    renderModerated();

    expect(screen.getAllByText('Request to join').length).toBeGreaterThan(0);
    expect(screen.queryByText('Join')).toBeNull();
    expect(screen.getAllByText('Redeem invite code').length).toBeGreaterThan(0);
  });

  it('roster still loading: renders no join affordances at all (not even invite-code)', () => {
    holders.isRosterLoading = true;
    renderModerated();

    expect(screen.queryByText('Join')).toBeNull();
    expect(screen.queryByText('Redeem invite code')).toBeNull();
    expect(screen.queryByText('Member')).toBeNull();
  });

  it('anonymous: no moderated join affordances at all', () => {
    holders.activeUser = null;
    renderModerated();

    expect(screen.queryByText('Join')).toBeNull();
    expect(screen.queryByText('Redeem invite code')).toBeNull();
    expect(screen.queryByText('Member')).toBeNull();
  });

  it('invite-code input submits with the typed code', async () => {
    const service = /** @type {import('vitest').Mock} */ (joinCommunityGroup);
    service.mockResolvedValueOnce(undefined);
    renderModerated();

    await fireEvent.click(screen.getByText('Redeem invite code'));
    const input = screen.getByLabelText('Code');
    await fireEvent.input(input, { target: { value: 'sekrit' } });
    await fireEvent.click(screen.getByText('Redeem'));

    await waitFor(() =>
      expect(service).toHaveBeenCalledWith({
        pointer: ROOT_POINTER,
        code: 'sekrit',
        user: USER
      })
    );
    await waitFor(() =>
      expect(screen.getAllByText('Request sent — waiting for approval.').length).toBeGreaterThan(0)
    );
    expect(holders.refresh).toHaveBeenCalled();
  });

  it('bare join button sends a plain request and flips to the pending state', async () => {
    const service = /** @type {import('vitest').Mock} */ (joinCommunityGroup);
    service.mockResolvedValueOnce(undefined);
    renderModerated();

    await fireEvent.click(screen.getByText('Join'));

    await waitFor(() =>
      expect(service).toHaveBeenCalledWith({ pointer: ROOT_POINTER, user: USER })
    );
    await waitFor(() =>
      expect(screen.getAllByText('Request sent — waiting for approval.').length).toBeGreaterThan(0)
    );
  });

  it('pending state (requestSent): keeps the invite-code affordance alongside the pending message', async () => {
    // Redeeming a code is always legitimate, even with a bare 9021 already
    // outstanding — the pending message must not replace the toggle/input.
    const service = /** @type {import('vitest').Mock} */ (joinCommunityGroup);
    service.mockResolvedValueOnce(undefined);
    renderModerated();

    await fireEvent.click(screen.getByText('Join'));
    await waitFor(() =>
      expect(screen.getAllByText('Request sent — waiting for approval.').length).toBeGreaterThan(0)
    );

    // Invite toggle is still rendered in the pending state.
    expect(screen.getAllByText('Redeem invite code').length).toBeGreaterThan(0);

    // And the input still works from the pending state.
    await fireEvent.click(screen.getByText('Redeem invite code'));
    expect(screen.getByPlaceholderText('Code')).toBeTruthy();
  });

  it('a membership-refusal error gets the friendlier toast', async () => {
    const service = /** @type {import('vitest').Mock} */ (joinCommunityGroup);
    service.mockRejectedValueOnce(new Error('not a member'));
    renderModerated();

    await fireEvent.click(screen.getByText('Join'));

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('The relay declined this join request.', 'error')
    );
  });

  it('any other relay rejection toasts the raw reason', async () => {
    const service = /** @type {import('vitest').Mock} */ (joinCommunityGroup);
    service.mockRejectedValueOnce(new Error('rate limited'));
    renderModerated();

    await fireEvent.click(screen.getByText('Join'));

    await waitFor(() =>
      expect(showToast).toHaveBeenCalledWith('Join failed: rate limited', 'error')
    );
  });

  // Task A6: a DM invite link carries `?join=<code>` — the modal opens and
  // prefills, but redeeming stays the recipient's explicit click (consent
  // on arrival), never automatic on page load.
  it('a ?join= param prefills and opens the invite-code modal; submit is still the explicit consent', async () => {
    pageUrlHolder.url = new URL('http://localhost/c/test?join=CODE123');
    const service = /** @type {import('vitest').Mock} */ (joinCommunityGroup);
    service.mockResolvedValueOnce(undefined);
    renderModerated();

    const input = /** @type {HTMLInputElement} */ (screen.getByLabelText('Code'));
    expect(input.value).toBe('CODE123');
    expect(service).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByText('Redeem'));

    await waitFor(() =>
      expect(service).toHaveBeenCalledWith({ pointer: ROOT_POINTER, code: 'CODE123', user: USER })
    );
  });

  // Invite link / QR scanned without an account: the visitor is pointed at
  // sign-in instead of a dead input, and the ?join= param is NOT stripped,
  // so the modal comes back prefilled once they are signed in.
  it('logged out, a ?join= param opens a sign-in prompt and keeps the param in the URL', async () => {
    pageUrlHolder.url = new URL('http://localhost/c/test?join=CODE123');
    holders.activeUser = null;
    const { goto } = await import('$app/navigation');
    renderModerated();

    expect(screen.getByTestId('invite-code-login-hint')).toBeTruthy();
    expect(screen.queryByTestId('invite-code-input')).toBeNull();
    expect(goto).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByTestId('invite-code-login'));
    expect(modalStoreMock.openModal).toHaveBeenCalledWith('login');
    expect(screen.queryByTestId('invite-code-login-hint')).toBeNull();
  });
});

// The description shown on a community page is the community's kind-0 `about`
// — the single source every other surface (cards, discover, OG, the NIP-29
// 39000) already reads. The hero used to read `communikeyEvent.content`, which
// every app write path leaves empty, so it silently showed nothing.
describe('CommunityProfileHero — description + location', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    holders.joined = false;
    holders.activeUser = null;
    holders.rosterPointer = null;
    holders.isMember = false;
    holders.metadataByKey = {};
    formRefHolder.value = null;
  });

  const renderHero = (/** @type {any} */ props) =>
    render(CommunityProfileHero, {
      props: {
        communityId: 'x'.repeat(64),
        communikeyEvent: OPEN_EVENT,
        profileEvent: PROFILE_EVENT,
        onNavigateToAbout: vi.fn(),
        onMembersClick: vi.fn(),
        ...props
      }
    });

  it('shows the description from the community kind-0 about', () => {
    renderHero({
      profileEvent: {
        content: JSON.stringify({ name: 'Test Community', about: 'Wir lernen gemeinsam' })
      }
    });
    expect(screen.getByText('Wir lernen gemeinsam')).toBeTruthy();
  });

  it('ignores stale 10222 event content (never written by this app)', () => {
    renderHero({
      communikeyEvent: { ...OPEN_EVENT, content: 'legacy content blob' },
      profileEvent: { content: JSON.stringify({ name: 'Test Community' }) }
    });
    expect(screen.queryByText('legacy content blob')).toBeNull();
  });

  it('shows the community location from the 10222 location tag', () => {
    renderHero({
      communikeyEvent: { kind: 10222, tags: [['location', 'Bremen, Deutschland']] }
    });
    expect(screen.getByText('Bremen, Deutschland')).toBeTruthy();
  });
});

describe('CommunityProfileHero — image licenses (issue 1ff3b524)', () => {
  const HASH = 'c'.repeat(64);
  const PICTURE = `https://blossom.edufeed.org/${HASH}.png`;

  beforeEach(() => {
    licenseHolders.byHash = {};
  });

  it('lists the community picture license when its Blossom hash has a kind 1063', () => {
    licenseHolders.byHash[HASH] = {
      status: 'found',
      event: {
        id: 'd'.repeat(64),
        kind: 1063,
        pubkey: 'x'.repeat(64),
        created_at: 1,
        content: '',
        tags: [
          ['x', HASH],
          ['license', 'https://creativecommons.org/licenses/by/4.0/'],
          ['credit', 'Brot für die Welt']
        ]
      }
    };
    const { container } = render(CommunityProfileHero, {
      props: {
        communityId: 'x'.repeat(64),
        communikeyEvent: OPEN_EVENT,
        profileEvent: { name: 'Test Community', picture: PICTURE },
        onNavigateToAbout: vi.fn(),
        onMembersClick: vi.fn()
      }
    });
    const row = container.querySelector('[data-testid="profile-image-licenses"]');
    expect(row).toBeTruthy();
    expect(row?.textContent).toContain('Profilbild');
    expect(row?.textContent).toContain('CC BY 4.0');
    expect(row?.textContent).toContain('Brot für die Welt');
  });

  it('shows nothing for a picture without an attestation', () => {
    const { container } = render(CommunityProfileHero, {
      props: {
        communityId: 'x'.repeat(64),
        communikeyEvent: OPEN_EVENT,
        profileEvent: { name: 'Test Community', picture: PICTURE },
        onNavigateToAbout: vi.fn(),
        onMembersClick: vi.fn()
      }
    });
    expect(container.querySelector('[data-testid="profile-image-licenses"]')).toBeFalsy();
    expect(container.querySelector('[data-testid="license-caution"]')).toBeFalsy();
  });
});

describe('CommunityProfileHero — banner', () => {
  // A fixed h-24/h-32 box cropped a 3:1 banner to a 13:1 strip on a wide
  // screen (2026-12-29): the box follows the banner's usual 3:1 shape instead.
  it('sizes the banner box by aspect ratio, not by a fixed height', () => {
    const { container } = render(CommunityProfileHero, {
      props: {
        communityId: 'x'.repeat(64),
        communikeyEvent: OPEN_EVENT,
        profileEvent: { ...PROFILE_EVENT, banner: 'https://example.org/banner.jpg' },
        onNavigateToAbout: vi.fn(),
        onMembersClick: vi.fn()
      }
    });

    const box = /** @type {HTMLElement} */ (
      container.querySelector('img[src="https://example.org/banner.jpg"]')?.parentElement
    );
    expect(box.classList.contains('aspect-[3/1]')).toBe(true);
    expect([...box.classList].some((c) => /^(md:)?h-\d+$/.test(c))).toBe(false);
  });
});
