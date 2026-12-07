// @ts-nocheck
/**
 * TermiAssistant — the chat assistant that carries the account-setup hints
 * formerly shown as info banners (backup file, NIP-65 relay list, kind 10050
 * DM relays). Ports the behavior matrix of the old banner tests:
 *
 *  - backup hint only for in-app-signup nsec accounts, hidden by the
 *    downloaded/dismissed flags, reactive "done" after markBackupDownloaded
 *  - relays hint only after the network check settles; primary action
 *    publishes the default list, secondary routes to settings
 *  - dm hint from the dm-service self-check; primary action backfills
 *  - profile hint when no kind 0 exists after settle; action opens the
 *    profile-edit modal, hidden by an existing profile or the dismiss flag
 *  - launcher badge counts open hints
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { tick, flushSync } from 'svelte';
import { render, fireEvent } from '@testing-library/svelte';

// Message catalog: echo the key (params ignored).
// Unlisted keys keep their real messages, so modules reading others at load still work.
// The groupsList hint reads the roster and the kind-10009 list; inert here.
vi.mock('$lib/groups/groups-list-sync.svelte.js', () => ({
  useGroupsListAdditions: () => () => []
}));
vi.mock('$lib/paraglide/messages', async (importOriginal) => ({
  ...(await importOriginal()),
  ...Object.fromEntries(
    [
      'termi_launcher_aria',
      'termi_header_sub',
      'termi_expand_aria',
      'termi_collapse_aria',
      'termi_greeting',
      'termi_greeting_named',
      'termi_greeting_hint_one',
      'termi_greeting_hint_many',
      'termi_hint_done_chip',
      'termi_hint_dismiss_aria',
      'termi_hint_relays_doing',
      'termi_hint_dm_doing',
      'termi_hint_nip05_title',
      'termi_hint_nip05_body',
      'termi_hint_nip05_cta',
      'termi_hint_profile_title',
      'termi_hint_profile_body',
      'termi_hint_profile_cta',
      'termi_hint_signer_title',
      'termi_hint_signer_body',
      'termi_hint_signer_cta',
      'concord_invite_hint_title',
      'concord_invite_hint_body',
      'concord_invite_hint_action',
      'termi_sugg_1_q',
      'termi_sugg_1_a',
      'termi_sugg_2_q',
      'termi_sugg_2_a',
      'termi_sugg_3_q',
      'termi_sugg_3_a',
      'termi_fallback',
      'termi_static_notice',
      'termi_input_placeholder',
      'termi_input_aria',
      'termi_send_aria',
      'aria_close_modal',
      'auth_backup_banner_title',
      'auth_backup_banner_body',
      'auth_backup_banner_download_cta',
      'relay_list_banner_title',
      'relay_list_banner_body',
      'relay_list_banner_body_nsec',
      'relay_list_banner_use_cta',
      'relay_list_banner_customize_cta',
      'dm_relay_banner_title',
      'dm_relay_banner_body',
      'dm_relay_banner_use_cta',
      'dm_relay_banner_customize_cta',
      'termi_hint_nip05_pending_title',
      'termi_hint_nip05_pending_body',
      'termi_hint_nip05_ready_title',
      'termi_hint_nip05_ready_body',
      'termi_hint_nip05_ready_cta',
      'termi_hint_nip05_ready_doing',
      'termi_hint_setup_title',
      'termi_hint_setup_body',
      'termi_hint_setup_cta',
      'termi_hint_setup_doing',
      'termi_hint_setup_communities_link'
    ].map((key) => [key, () => key])
  )
}));

const mockGoto = vi.hoisted(() => vi.fn());
const mockReplaceState = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto: mockGoto, replaceState: mockReplaceState }));
vi.mock('$app/state', () => import('./fixtures/app-state-mock.svelte.js'));

// The active-user mock must be a genuine Svelte rune signal (not a plain
// object) so the hook's own $effects — which track getActiveUser() the same
// way production's real useActiveUser() does — actually re-run on a
// mid-session account switch, the exact scenario this suite exercises below.
// $state can only be created inside a file the Svelte compiler processes
// (.svelte.js), so the box lives in ./__mocks__/reactive-box.svelte.js and is
// created inside the (async) mock factory — vi.hoisted callbacks run before
// this file's own imports resolve, so they can't reference it directly.
const mockNip44Decrypt = vi.hoisted(() => vi.fn());
// pubkey matches EXT_PUBKEY — the account most nip05 scenarios activate.
const mockManager = vi.hoisted(() => ({
  // nip05-ready-alert follows account switches through active$; the
  // Termi tests drive the user through __activeUserBox instead.
  active$: { subscribe: () => ({ unsubscribe() {} }) },
  active: {
    pubkey: 'b'.repeat(64),
    signer: {
      signEvent: vi.fn(),
      nip44: { decrypt: (...args) => mockNip44Decrypt(...args) }
    }
  }
}));
vi.mock('$lib/stores/accounts.svelte', async () => {
  const { createReactiveBox } = await import('./__mocks__/reactive-box.svelte.js');
  const { BehaviorSubject } = await import('rxjs');
  const activeUserBox = createReactiveBox(null);
  // nip05-ready-alert follows account switches through `manager.active$`
  // (a real BehaviorSubject in applesauce); the mock has to offer one too,
  // or useAssistantHints throws at mount.
  /** @type {any} */ (mockManager).active$ = new BehaviorSubject(mockManager.active);
  return {
    useActiveUser: () => () => activeUserBox.value,
    manager: mockManager,
    __activeUserBox: activeUserBox
  };
});

const mockModalStore = vi.hoisted(() => ({ openModal: vi.fn(), closeModal: vi.fn() }));
vi.mock('$lib/stores/modal.svelte.js', () => ({ modalStore: mockModalStore }));

// Relay-list check plumbing: the replaceable subscription emits mockRelayListEvent.
const mockRelayListEvent = vi.hoisted(() => ({ value: null }));
const mockProfileEvent = vi.hoisted(() => ({ value: null }));
/** The latest kind 0 subscriber, to emit a later removal (deletion). */
const mockProfileCb = vi.hoisted(() => ({ value: null }));
/** Every kind 10002 subscriber (the relay-list check and the relay-health probe). */
const mockRelayListCbs = vi.hoisted(() => ({ value: [] }));
/** The active user's own kind 1069 membership applications. */
const mockApplicationEvents = vi.hoisted(() => ({ value: [] }));
vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  pool: {},
  eventStore: {
    // Membership grant detection (nip05 hint) subscribes to the user's own
    // kind 1069 applications.
    timeline: () => ({
      subscribe: (cb) => {
        cb(mockApplicationEvents.value);
        return { unsubscribe: vi.fn() };
      }
    }),
    replaceable: (kind) => ({
      subscribe: (cb) => {
        if (kind === 0) mockProfileCb.value = cb;
        if (kind === 10002) mockRelayListCbs.value.push(cb);
        cb(kind === 0 ? mockProfileEvent.value : mockRelayListEvent.value);
        return { unsubscribe: vi.fn() };
      }
    })
  }
}));
vi.mock('$lib/loaders/relay-list-loader.js', () => ({
  createRelayListLoader: () => ({ subscribe: () => ({ unsubscribe: vi.fn() }) })
}));
vi.mock('$lib/services/relay-service.svelte.js', () => ({
  getRelayListLookupRelays: () => []
}));

const mockDefaultRelays = vi.hoisted(() => ({ value: ['wss://a.example/'] }));
const mockDefaultDmRelays = vi.hoisted(() => ({ value: ['wss://dm.example/'] }));
vi.mock('$lib/helpers/relay-helper.js', () => ({
  getDefaultRelayList: () => mockDefaultRelays.value,
  getDefaultDmRelays: () => mockDefaultDmRelays.value,
  getCommunikeyRelays: () => [],
  getAllLookupRelays: () => [],
  hasMailboxRelays: (e) => !!e && (e.tags || []).some((t) => t[0] === 'r')
}));

// Pulled in through the nip05 hint's membership-grant detection.
const mockActionRun = vi.hoisted(() => vi.fn(async () => {}));
const mockFetchEvents = vi.hoisted(() =>
  vi.fn(() => ({ subscribe: () => ({ unsubscribe: vi.fn() }) }))
);
vi.mock('$lib/loaders/base.js', () => ({
  timedPool: () => ({}),
  fetchEvents: mockFetchEvents
}));
const mockJoined = vi.hoisted(() => ({ list: [], status: 'ready', retry: vi.fn() }));
vi.mock('$lib/stores/joined-communities-list.svelte.js', () => ({
  useJoinedCommunitiesState: () => ({
    list: () => mockJoined.list,
    status: () => mockJoined.status,
    retry: () => mockJoined.retry()
  })
}));
const mockSignup = vi.hoisted(() => ({ value: { suggestedCommunities: [] } }));
// The joinRequests hint's hook drags in the NIP-29 roster/relay-auth
// machinery (my-groups, channel-rosters, pool.relay …); it has its own
// tests, so stub it to "nothing pending" here.
// The groupAdded hint reads the inbox's unread-by-type counter.
vi.mock('$lib/services/inbox-service.svelte.js', () => ({
  getUnreadByType: () => ({})
}));
vi.mock('$lib/groups/join-request-alerts.svelte.js', () => ({
  useAdminJoinRequestAlert: () => () => ({ count: 0, communities: [] })
}));
vi.mock('$lib/stores/action-runner.svelte.js', () => ({
  actionRunner: { run: mockActionRun },
  actionRunnerOptimistic: { run: vi.fn() }
}));

const mockPublishDefault = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock('$lib/services/relay-list-backfill.js', () => ({
  publishDefaultRelayList: mockPublishDefault
}));
const mockEnsureDm = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock('$lib/services/dm-relay-backfill.js', () => ({ ensureDmRelayList: mockEnsureDm }));

const mockDmStatus = vi.hoisted(() => ({ value: 'idle' }));
vi.mock('$lib/services/dm-service.svelte.js', () => ({
  getDmRelayCheckStatus: () => mockDmStatus.value
}));

vi.mock('$lib/stores/user-profile.svelte.js', () => ({ useUserProfile: () => () => null }));

const mockMembership = vi.hoisted(() => ({ value: { enabled: false, handleDomain: '' } }));
// The hints hook also starts the Blossom eligibility store, which waits on
// `configReady` — not part of this suite's config stub.
vi.mock('$lib/stores/blossom-eligibility.svelte.js', () => ({
  initBlossomEligibility: () => {},
  getBlossomEligibility: () => 'unknown'
}));
vi.mock('$lib/stores/config.svelte.js', () => ({
  runtimeConfig: {
    get membership() {
      return mockMembership.value;
    },
    get signup() {
      return mockSignup.value;
    }
  }
}));

import TermiAssistant from '../assistant/TermiAssistant.svelte';
import { markBackupDownloaded } from '$lib/stores/backup-flags.svelte.js';
import { stopNip05ReadyAlert } from '$lib/stores/nip05-ready-alert.svelte.js';
// Reactive box (see the vi.mock('$lib/stores/accounts.svelte', ...) factory
// above) — tests still just assign mockActiveUser.value like a plain object.
import { __activeUserBox as mockActiveUser } from '$lib/stores/accounts.svelte';

const NSEC_PUBKEY = 'a'.repeat(64);
const EXT_PUBKEY = 'b'.repeat(64);

function signedUpNsecUser() {
  localStorage.setItem(`signed-up-here:${NSEC_PUBKEY}`, '1');
  return { type: 'nsec', pubkey: NSEC_PUBKEY };
}

// An extension that encrypts (Alby, nos2x) — one without NIP-44 opens the
// signer hint, which these scenarios are not about.
function extensionUser(pubkey) {
  return {
    type: 'extension',
    pubkey,
    signer: { nip44: { encrypt: async () => '', decrypt: async () => '' } }
  };
}

async function openTermi(container) {
  await fireEvent.click(container.querySelector('[data-testid="termi-launcher"]'));
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  mockActiveUser.value = null;
  mockRelayListEvent.value = { tags: [['r', 'wss://a.example/']] }; // relay list present
  mockDmStatus.value = 'present';
  mockMembership.value = { enabled: false, handleDomain: '' };
  mockProfileEvent.value = {
    kind: 0,
    content: JSON.stringify({ nip05: 'me@edufeed.org' }),
    tags: []
  };
  mockApplicationEvents.value = [];
  mockJoined.list = [];
  mockJoined.status = 'ready';
  mockJoined.retry = vi.fn();
  mockRelayListCbs.value = [];
  mockSignup.value = { suggestedCommunities: [] };
  mockNip44Decrypt.mockResolvedValue(JSON.stringify([['response', 'wished_handle', 'maria']]));
  // Keep the grant hook's .well-known check inert unless a test overrides it.
  globalThis.fetch = vi.fn(async () => ({ ok: false }));
});

afterEach(() => {
  // Grant detection is a module singleton (idempotent init) — tear it down
  // so the next test's account/fixtures start a fresh host.
  stopNip05ReadyAlert();
  vi.useRealTimers();
  globalThis.fetch = originalFetch;
});

/**
 * Wait for the nip05 "ready" hint's action to appear. Grant detection runs
 * behind dynamic imports plus the decrypt → .well-known chain, so a fixed
 * microtask budget is not enough; vi.waitFor also advances the fake timers
 * (the profile-settle timeout) on every check.
 * @param {HTMLElement} container
 */
async function waitForNip05Action(container) {
  await vi.waitFor(
    () => {
      // Push the profile-settle timeout (a fake timer) along with every poll.
      vi.advanceTimersByTime(6000);
      flushSync();
      // The 'apply' variant renders the same action button first; wait for
      // the 'ready' card (its CTA is the one-click activation).
      const action = container.querySelector('[data-testid="termi-hint-nip05-action"]');
      expect(action?.textContent).toContain('termi_hint_nip05_ready_cta');
    },
    { timeout: 10_000, interval: 50 }
  );
}

describe('TermiAssistant launcher + hints', () => {
  it('shows the backup hint for an in-app-signup nsec account', async () => {
    mockActiveUser.value = signedUpNsecUser();
    const { container } = render(TermiAssistant);
    expect(container.querySelector('[data-testid="termi-badge"]')?.textContent.trim()).toBe('1');

    await openTermi(container);
    expect(container.querySelector('[data-testid="termi-hint-backup"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="termi-hint-relays"]')).toBeNull();
    expect(container.querySelector('[data-testid="termi-hint-dm"]')).toBeNull();
  });

  it('shows no backup hint for extension accounts or once the file was downloaded', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    const { container, unmount } = render(TermiAssistant);
    await openTermi(container);
    expect(container.querySelector('[data-testid="termi-hint-backup"]')).toBeNull();
    unmount();

    mockActiveUser.value = signedUpNsecUser();
    localStorage.setItem(`backup-downloaded:${NSEC_PUBKEY}`, '1');
    const r = render(TermiAssistant);
    await openTermi(r.container);
    expect(r.container.querySelector('[data-testid="termi-hint-backup"]')).toBeNull();
    r.unmount();
  });

  // Issue ddce9cc0 (C): the old permanent "Später" flag let a never-backed-up
  // key go silent forever. The hint now returns every visit until downloaded.
  it('a stale backup-banner-dismissed flag no longer hides the hint, and dismissing it writes no flag', async () => {
    mockActiveUser.value = signedUpNsecUser();
    localStorage.setItem(`backup-banner-dismissed:${NSEC_PUBKEY}`, '1');
    const { container } = render(TermiAssistant);
    await openTermi(container);
    expect(container.querySelector('[data-testid="termi-hint-backup"]')).not.toBeNull();

    await fireEvent.click(container.querySelector('[data-testid="termi-hint-backup-dismiss"]'));
    expect(container.querySelector('[data-testid="termi-hint-backup"]')).toBeNull();
    expect(Object.keys(localStorage).filter((k) => k.startsWith('backup-'))).toEqual([
      `backup-banner-dismissed:${NSEC_PUBKEY}`
    ]);
  });

  it('backup action opens the recovery modal; hint flips to done when the flag lands', async () => {
    mockActiveUser.value = signedUpNsecUser();
    const { container } = render(TermiAssistant);
    await openTermi(container);

    await fireEvent.click(container.querySelector('[data-testid="termi-hint-backup-action"]'));
    expect(mockModalStore.openModal).toHaveBeenCalledWith('recovery-download');

    markBackupDownloaded(NSEC_PUBKEY);
    flushSync();
    await tick();
    const hint = container.querySelector('[data-testid="termi-hint-backup"]');
    expect(hint).not.toBeNull(); // stays visible as a "done" message this session
    expect(hint.querySelector('[data-testid="termi-hint-backup-action"]')).toBeNull();
  });

  it('shows the relays hint only after the check settles, with working actions', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockRelayListEvent.value = null; // no kind 10002
    const { container } = render(TermiAssistant);
    await openTermi(container);
    expect(container.querySelector('[data-testid="termi-hint-relays"]')).toBeNull(); // not settled

    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-relays"]')).not.toBeNull();

    await fireEvent.click(container.querySelector('[data-testid="termi-hint-relays-action"]'));
    expect(mockPublishDefault).toHaveBeenCalledWith(mockManager.active.signer);

    // action ran → doing state (typing indicator, no buttons)
    flushSync();
    expect(container.querySelector('[data-testid="termi-hint-relays-action"]')).toBeNull();
  });

  it('relays secondary action routes to relay settings', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockRelayListEvent.value = null;
    const { container } = render(TermiAssistant);
    vi.advanceTimersByTime(5000);
    flushSync();
    await openTermi(container);

    await fireEvent.click(container.querySelector('[data-testid="termi-hint-relays-secondary"]'));
    expect(mockGoto).toHaveBeenCalledWith('/settings#relay-settings');
  });

  it('shows the dm hint when the self-check reports absent and backfills on action', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockDmStatus.value = 'absent';
    const { container } = render(TermiAssistant);
    expect(container.querySelector('[data-testid="termi-badge"]')?.textContent.trim()).toBe('1');
    await openTermi(container);

    await fireEvent.click(container.querySelector('[data-testid="termi-hint-dm-action"]'));
    expect(mockEnsureDm).toHaveBeenCalled();
  });

  it('shows the nip05 hint when membership is enabled and the profile has none, action opens the application modal', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockMembership.value = { enabled: true, handleDomain: 'edufeed.org' };
    mockProfileEvent.value = { kind: 0, content: JSON.stringify({ name: 'test' }), tags: [] };
    const { container } = render(TermiAssistant);
    await openTermi(container);

    expect(container.querySelector('[data-testid="termi-hint-nip05"]')).not.toBeNull();
    await fireEvent.click(container.querySelector('[data-testid="termi-hint-nip05-action"]'));
    // The form comes to the user, rather than sending them to /settings to
    // hunt for the membership card and click a second time.
    expect(mockModalStore.openModal).toHaveBeenCalledWith('membershipApply');
    expect(mockGoto).not.toHaveBeenCalled();
  });

  it(
    'one-click activates a granted handle by publishing the profile update',
    { timeout: 15_000 },
    async () => {
      mockActiveUser.value = extensionUser(EXT_PUBKEY);
      mockMembership.value = {
        enabled: true,
        handleDomain: 'edufeed.org',
        formAddress: `30168:${'a'.repeat(64)}:edufeed-membership`,
        adminPubkeys: ['a'.repeat(64)]
      };
      mockProfileEvent.value = { kind: 0, content: JSON.stringify({ name: 'test' }), tags: [] };
      mockApplicationEvents.value = [
        {
          id: 'app-1',
          kind: 1069,
          pubkey: EXT_PUBKEY,
          created_at: 1,
          content: '<ciphertext>',
          tags: [
            ['a', `30168:${'a'.repeat(64)}:edufeed-membership`],
            ['p', 'a'.repeat(64)],
            ['encrypted']
          ]
        }
      ];
      globalThis.fetch = vi.fn(async () => ({
        ok: true,
        json: async () => ({ names: { maria: EXT_PUBKEY } })
      }));

      const { container } = render(TermiAssistant);
      await openTermi(container);
      await waitForNip05Action(container);

      await fireEvent.click(container.querySelector('[data-testid="termi-hint-nip05-action"]'));
      await vi.waitFor(() =>
        expect(mockActionRun).toHaveBeenCalledWith(expect.anything(), {
          nip05: 'maria@edufeed.org'
        })
      );
      expect(mockGoto).not.toHaveBeenCalled();
    }
  );

  it(
    'routes Activate to settings when the user has no kind 0 profile yet',
    { timeout: 15_000 },
    async () => {
      // UpdateProfile throws without an existing profile — the one-click must
      // not fire-and-swallow that; it hands over to the settings flow instead.
      mockActiveUser.value = extensionUser(EXT_PUBKEY);
      mockMembership.value = {
        enabled: true,
        handleDomain: 'edufeed.org',
        formAddress: `30168:${'a'.repeat(64)}:edufeed-membership`,
        adminPubkeys: ['a'.repeat(64)]
      };
      mockProfileEvent.value = null; // no kind 0
      mockApplicationEvents.value = [
        {
          id: 'app-1',
          kind: 1069,
          pubkey: EXT_PUBKEY,
          created_at: 1,
          content: '<ciphertext>',
          tags: [
            ['a', `30168:${'a'.repeat(64)}:edufeed-membership`],
            ['p', 'a'.repeat(64)],
            ['encrypted']
          ]
        }
      ];
      globalThis.fetch = vi.fn(async () => ({
        ok: true,
        json: async () => ({ names: { maria: EXT_PUBKEY } })
      }));

      const { container } = render(TermiAssistant);
      await openTermi(container);
      // The profile check settles via its timeout — vi.waitFor advances the
      // fake clock while polling.
      await waitForNip05Action(container);

      await fireEvent.click(container.querySelector('[data-testid="termi-hint-nip05-action"]'));
      await vi.waitFor(() => expect(mockGoto).toHaveBeenCalledWith('/settings'));
      expect(mockActionRun).not.toHaveBeenCalled();
    }
  );

  it('shows no nip05 hint when the profile has one or membership is disabled', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockMembership.value = { enabled: true, handleDomain: 'edufeed.org' };
    let r = render(TermiAssistant);
    await openTermi(r.container);
    expect(r.container.querySelector('[data-testid="termi-hint-nip05"]')).toBeNull();
    r.unmount();

    mockMembership.value = { enabled: false, handleDomain: '' };
    mockProfileEvent.value = { kind: 0, content: JSON.stringify({ name: 'x' }), tags: [] };
    r = render(TermiAssistant);
    await openTermi(r.container);
    expect(r.container.querySelector('[data-testid="termi-hint-nip05"]')).toBeNull();
  });

  it('shows no nip05 hint when its dismiss flag is set', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockMembership.value = { enabled: true, handleDomain: 'edufeed.org' };
    mockProfileEvent.value = { kind: 0, content: JSON.stringify({ name: 'test' }), tags: [] };
    localStorage.setItem(`nip05-hint-dismissed:${EXT_PUBKEY}`, '1');
    const { container } = render(TermiAssistant);
    await openTermi(container);
    expect(container.querySelector('[data-testid="termi-hint-nip05"]')).toBeNull();
  });

  it('shows the profile hint when no kind 0 exists after settle, action opens the profile modal', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockProfileEvent.value = null; // no kind 0 anywhere
    const { container } = render(TermiAssistant);
    await openTermi(container);
    // Not settled yet: a missing profile is only concluded after the timeout.
    expect(container.querySelector('[data-testid="termi-hint-profile"]')).toBeNull();

    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-profile"]')).not.toBeNull();

    await fireEvent.click(container.querySelector('[data-testid="termi-hint-profile-action"]'));
    expect(mockModalStore.openModal).toHaveBeenCalledWith('profile', {
      profile: {},
      pubkey: EXT_PUBKEY
    });
  });

  it('shows no profile hint when a kind 0 exists or the dismiss flag is set', async () => {
    // Kind 0 present (beforeEach default fixture) → no hint even after settle.
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    let r = render(TermiAssistant);
    vi.advanceTimersByTime(5000);
    flushSync();
    await openTermi(r.container);
    expect(r.container.querySelector('[data-testid="termi-hint-profile"]')).toBeNull();
    r.unmount();

    // Missing kind 0 but dismissed for this pubkey → no hint.
    mockProfileEvent.value = null;
    localStorage.setItem(`profile-hint-dismissed:${EXT_PUBKEY}`, '1');
    r = render(TermiAssistant);
    vi.advanceTimersByTime(5000);
    flushSync();
    await openTermi(r.container);
    expect(r.container.querySelector('[data-testid="termi-hint-profile"]')).toBeNull();
  });

  it("loads the user's own identity deletions once the account is active", async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    render(TermiAssistant);
    flushSync();
    expect(mockFetchEvents).toHaveBeenCalledWith(expect.any(Array), {
      kinds: [5],
      authors: [EXT_PUBKEY],
      '#k': ['0', '3', '10002', '10050', '30000']
    });
  });

  it('shows one setup message instead of the profile and relays hints when both are missing', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockProfileEvent.value = null;
    mockRelayListEvent.value = null;
    mockPublishDefault.mockResolvedValueOnce(undefined);
    const { container } = render(TermiAssistant);
    await openTermi(container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="termi-hint-relays"]')).toBeNull();
    expect(container.querySelector('[data-testid="termi-hint-profile"]')).toBeNull();
    // No suggested communities configured → no communities link.
    expect(container.querySelector('[data-testid="termi-hint-setup-link"]')).toBeNull();

    await fireEvent.click(container.querySelector('[data-testid="termi-hint-setup-action"]'));
    expect(mockPublishDefault).toHaveBeenCalledWith(mockManager.active.signer);
    expect(mockEnsureDm).not.toHaveBeenCalled(); // DM relays are present
    await vi.waitFor(() =>
      expect(mockModalStore.openModal).toHaveBeenCalledWith('profile', {
        profile: {},
        pubkey: EXT_PUBKEY
      })
    );
    // The write relays just changed: the membership check runs again.
    expect(mockJoined.retry).toHaveBeenCalled();

    // The relay list lands while the profile form is open: the single profile
    // hint must not pop up behind it — the setup message is still the one card.
    for (const cb of mockRelayListCbs.value) cb({ tags: [['r', 'wss://a.example/']] });
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-profile"]')).toBeNull();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')).not.toBeNull();
  });

  it('treats a profile that was loaded and then deleted as missing', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockRelayListEvent.value = null;
    const { container } = render(TermiAssistant);
    await openTermi(container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    // Profile present: only the relays hint.
    expect(container.querySelector('[data-testid="termi-hint-setup"]')).toBeNull();

    // The user's own deletion lands: the store removes the kind 0, the model emits undefined.
    mockProfileCb.value(undefined);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')).not.toBeNull();
  });

  it('a single hint shown before the setup card does not come back as a second done card', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockProfileEvent.value = null;
    const { container } = render(TermiAssistant);
    await openTermi(container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    // First only the profile is missing: the single card shows.
    expect(container.querySelector('[data-testid="termi-hint-profile"]')).not.toBeNull();

    // Then the relay list turns out to be gone too: the setup card takes over.
    for (const cb of mockRelayListCbs.value) cb(undefined);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="termi-hint-profile"]')).toBeNull();

    // Everything gets set up: one done card, not two.
    for (const cb of mockRelayListCbs.value) cb({ tags: [['r', 'wss://a.example/']] });
    mockProfileCb.value({ kind: 0, content: '{}', tags: [] });
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="termi-hint-profile"]')).toBeNull();
  });

  it('keeps the communities link on the setup card once it is done', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockProfileEvent.value = null;
    mockRelayListEvent.value = null;
    mockSignup.value = { suggestedCommunities: ['c'.repeat(64)] };
    const { container } = render(TermiAssistant);
    await openTermi(container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    for (const cb of mockRelayListCbs.value) cb({ tags: [['r', 'wss://a.example/']] });
    mockProfileCb.value({ kind: 0, content: '{}', tags: [] });
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')?.textContent).toContain(
      'termi_hint_done_chip'
    );
    expect(container.querySelector('[data-testid="termi-hint-setup-link"]')).not.toBeNull();
  });

  it('the setup card finishes when the parts that were missing are fixed, even if the DM check never settles', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockProfileEvent.value = null;
    mockRelayListEvent.value = null;
    mockDmStatus.value = 'checking'; // neither present nor absent
    const { container } = render(TermiAssistant);
    await openTermi(container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup-action"]')).not.toBeNull();

    for (const cb of mockRelayListCbs.value) cb({ tags: [['r', 'wss://a.example/']] });
    mockProfileCb.value({ kind: 0, content: '{}', tags: [] });
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')?.textContent).toContain(
      'termi_hint_done_chip'
    );
  });

  it('keeps the single hint when only one setting is missing', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockRelayListEvent.value = null;
    const { container } = render(TermiAssistant);
    await openTermi(container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')).toBeNull();
    expect(container.querySelector('[data-testid="termi-hint-relays"]')).not.toBeNull();
  });

  it('offers suggested communities on the setup message only when the membership list is known empty', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockProfileEvent.value = null;
    mockRelayListEvent.value = null;
    mockSignup.value = { suggestedCommunities: ['c'.repeat(64)] };
    let r = render(TermiAssistant);
    await openTermi(r.container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    await fireEvent.click(r.container.querySelector('[data-testid="termi-hint-setup-link"]'));
    expect(mockModalStore.openModal).toHaveBeenCalledWith('suggestedCommunities');
    r.unmount();

    // The relays could not say whether a list exists: joining would overwrite it.
    mockJoined.status = 'unavailable';
    r = render(TermiAssistant);
    await openTermi(r.container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    expect(r.container.querySelector('[data-testid="termi-hint-setup"]')).not.toBeNull();
    expect(r.container.querySelector('[data-testid="termi-hint-setup-link"]')).toBeNull();
  });

  it('dismissing the setup message keeps the single hints from taking its place', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockProfileEvent.value = null;
    mockRelayListEvent.value = null;
    let r = render(TermiAssistant);
    await openTermi(r.container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    await fireEvent.click(
      r.container.querySelector(
        '[data-testid="termi-hint-setup"] [title="termi_hint_dismiss_aria"]'
      )
    );
    r.unmount();

    r = render(TermiAssistant);
    await openTermi(r.container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    for (const id of ['setup', 'relays', 'profile']) {
      expect(r.container.querySelector(`[data-testid="termi-hint-${id}"]`)).toBeNull();
    }
  });

  it('renders no launcher badge when everything is set up', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    const { container } = render(TermiAssistant);
    expect(container.querySelector('[data-testid="termi-badge"]')).toBeNull();

    await openTermi(container);
    expect(container.querySelectorAll('[data-testid^="termi-hint-"]').length).toBe(0);
  });

  it('dismissing an open hint removes it and persists the per-account flag', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockDmStatus.value = 'absent';
    const { container } = render(TermiAssistant);
    await openTermi(container);
    expect(container.querySelector('[data-testid="termi-hint-dm"]')).not.toBeNull();

    await fireEvent.click(container.querySelector('[data-testid="termi-hint-dm-dismiss"]'));
    expect(container.querySelector('[data-testid="termi-hint-dm"]')).toBeNull();
    expect(localStorage.getItem(`dm-relay-banner-dismissed:${EXT_PUBKEY}`)).toBe('1');
  });

  it('resets session-dismissed hints on account switch', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockDmStatus.value = 'absent';
    const { container } = render(TermiAssistant);
    await openTermi(container);
    expect(container.querySelector('[data-testid="termi-hint-dm"]')).not.toBeNull();

    await fireEvent.click(container.querySelector('[data-testid="termi-hint-dm-dismiss"]'));
    expect(container.querySelector('[data-testid="termi-hint-dm"]')).toBeNull();

    // Switch to a different account with no dismiss flag of its own: the
    // session-local dismissed Set from account B must not leak and hide C's
    // legitimately open hint.
    mockActiveUser.value = extensionUser('c'.repeat(64));
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-dm"]')).not.toBeNull();
  });

  it('the setup card does not follow the user to another account in the same tab', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockProfileEvent.value = null;
    mockRelayListEvent.value = null;
    const { container } = render(TermiAssistant);
    await openTermi(container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')).not.toBeNull();

    // Account C is fully set up: no setup card, done or open.
    mockProfileEvent.value = { kind: 0, content: '{}', tags: [] };
    mockRelayListEvent.value = { tags: [['r', 'wss://a.example/']] };
    mockActiveUser.value = extensionUser('c'.repeat(64));
    flushSync();
    await tick();
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')).toBeNull();
  });

  it('a read-only account never gets the setup card, even after one that could sign', async () => {
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    mockProfileEvent.value = null;
    mockRelayListEvent.value = null;
    const { container } = render(TermiAssistant);
    await openTermi(container);
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')).not.toBeNull();

    mockActiveUser.value = { type: 'readonly', pubkey: 'd'.repeat(64) };
    flushSync();
    await tick();
    vi.advanceTimersByTime(5000);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-setup"]')).toBeNull();
  });

  it('dismissing a done card removes it without writing any dismiss flag', async () => {
    mockActiveUser.value = signedUpNsecUser();
    const { container } = render(TermiAssistant);
    await openTermi(container);

    markBackupDownloaded(NSEC_PUBKEY);
    flushSync();
    await tick();
    expect(container.querySelector('[data-testid="termi-hint-backup"]')).not.toBeNull();

    await fireEvent.click(container.querySelector('[data-testid="termi-hint-backup-dismiss"]'));
    expect(container.querySelector('[data-testid="termi-hint-backup"]')).toBeNull();
    expect(localStorage.getItem(`backup-banner-dismissed:${NSEC_PUBKEY}`)).toBeNull();
  });
  it('marks the launcher available while mounted and opens from the store', async () => {
    const { termiLauncher, openTermi: openFromStore } = await import(
      '$lib/stores/termi-launcher.svelte.js'
    );
    mockActiveUser.value = signedUpNsecUser();
    const { container, unmount } = render(TermiAssistant);
    expect(termiLauncher.available).toBe(true);
    expect(termiLauncher.openCount).toBe(1);
    expect(container.querySelector('[data-testid="termi-window"]')).toBeNull();
    openFromStore();
    flushSync();
    expect(container.querySelector('[data-testid="termi-window"]')).not.toBeNull();
    unmount();
    expect(termiLauncher.available).toBe(false);
    expect(termiLauncher.open).toBe(false);
  });

  it('closing while an answer runs keeps the window alive, hidden; it goes once the answer is done', async () => {
    const { termiLauncher, closeTermi } = await import('$lib/stores/termi-launcher.svelte.js');
    mockActiveUser.value = signedUpNsecUser();
    const { container, unmount } = render(TermiAssistant);
    await openTermi(container);
    const win = container.querySelector('[data-testid="termi-window"]');

    termiLauncher.busy = true;
    closeTermi();
    flushSync();
    // the same window, not a new one: its running request was never stopped
    expect(container.querySelector('[data-testid="termi-window"]')).toBe(win);
    expect(win.closest('[hidden]')).not.toBeNull();
    expect(container.querySelector('[data-testid="termi-launcher"]')).not.toBeNull();

    // reopened meanwhile: the same window again, visible
    termiLauncher.open = true;
    flushSync();
    expect(container.querySelector('[data-testid="termi-window"]')).toBe(win);
    expect(win.closest('[hidden]')).toBeNull();

    closeTermi();
    termiLauncher.busy = false;
    flushSync();
    expect(container.querySelector('[data-testid="termi-window"]')).toBeNull();
    expect(termiLauncher).toMatchObject({ expanded: false, workbench: false });
    unmount();
  });

  it('the launcher shows a dot for an answer that finished while closed; opening clears it', async () => {
    const { termiLauncher } = await import('$lib/stores/termi-launcher.svelte.js');
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    const { container, unmount } = render(TermiAssistant);
    flushSync();
    expect(container.querySelector('[data-testid="termi-answered"]')).toBeNull();
    termiLauncher.answered = true;
    flushSync();
    expect(container.querySelector('[data-testid="termi-answered"]')).not.toBeNull();
    termiLauncher.open = true;
    flushSync();
    await tick();
    expect(termiLauncher.answered).toBe(false);
    termiLauncher.open = false;
    unmount();
  });

  it('an account switch forgets the remembered conversation, also while the window is closed', async () => {
    const { termiLauncher } = await import('$lib/stores/termi-launcher.svelte.js');
    mockActiveUser.value = extensionUser(EXT_PUBKEY);
    render(TermiAssistant);
    flushSync();
    termiLauncher.lastId = 'c1';
    mockActiveUser.value = extensionUser('d'.repeat(64));
    flushSync();
    await tick();
    expect(termiLauncher.lastId).toBeNull();
  });

  it('openDraft opens the window with the draft pending; closing clears the request', async () => {
    const { termiLauncher, openDraft, closeTermi } = await import(
      '$lib/stores/termi-launcher.svelte.js'
    );
    openDraft('abc');
    expect(termiLauncher.open).toBe(true);
    expect(termiLauncher.pendingId).toBe('abc');
    closeTermi();
    expect(termiLauncher.pendingId).toBeNull();
  });

  it('closing the window clears ?termi=<id>, so a reload does not reopen the draft', async () => {
    const { page } = await import('./fixtures/app-state-mock.svelte.js');
    const { termiLauncher } = await import('$lib/stores/termi-launcher.svelte.js');
    mockActiveUser.value = signedUpNsecUser();
    page.url = new URL('http://localhost/dashboard?termi=abc');
    mockReplaceState.mockClear();
    const { getByLabelText, unmount } = render(TermiAssistant);
    flushSync();
    expect(termiLauncher.open).toBe(true);
    await fireEvent.click(getByLabelText('aria_close_modal'));
    expect(termiLauncher.open).toBe(false);
    expect(mockReplaceState).toHaveBeenCalledTimes(1);
    expect(mockReplaceState.mock.calls[0][0].searchParams.has('termi')).toBe(false);
    page.url = new URL('http://localhost/');
    unmount();
  });

  // issue wcqkalh3
  it('a press on the page closes the small window; a press inside it or in a dialog does not', async () => {
    mockActiveUser.value = signedUpNsecUser();
    const { termiLauncher } = await import('$lib/stores/termi-launcher.svelte.js');
    const { container, unmount } = render(TermiAssistant);
    await openTermi(container);
    const win = container.querySelector('[data-testid="termi-window"]');

    await fireEvent.pointerDown(win);
    expect(termiLauncher.open).toBe(true);

    const dialog = document.body.appendChild(document.createElement('dialog'));
    await fireEvent.pointerDown(dialog);
    expect(termiLauncher.open).toBe(true);
    dialog.remove();

    await fireEvent.pointerDown(document.body);
    expect(termiLauncher.open).toBe(false);
    unmount();
  });
});
