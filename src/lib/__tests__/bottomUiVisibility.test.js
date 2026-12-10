/**
 * @vitest-environment node
 */
import { describe, it, expect } from 'vitest';
import { hasStaticOwnBottomUI, isGuestCallLanding } from '../helpers/bottomUiVisibility.js';

describe('hasStaticOwnBottomUI', () => {
  it('hides on /create/ wizard routes', () => {
    expect(hasStaticOwnBottomUI({ pathname: '/create/resource/amb', viewParam: null })).toBe(true);
  });

  it('hides on the standalone Concord private-area route (/private/[id])', () => {
    expect(hasStaticOwnBottomUI({ pathname: '/private/abc123', viewParam: null })).toBe(true);
  });

  it('hides on the community public chat tab (?view=chat)', () => {
    expect(hasStaticOwnBottomUI({ pathname: '/c/npub1abc', viewParam: 'chat' })).toBe(true);
  });

  it('hides on the community Concord channels tab (?view=channels)', () => {
    expect(hasStaticOwnBottomUI({ pathname: '/c/npub1abc', viewParam: 'channels' })).toBe(true);
  });

  // A guest on a call link saw Termi's bubble and the "+" FAB on top of the
  // call chat (live test 2026-10-01): the landing page is the call only.
  it('hides on the guest call landing page (/call/<pointer>)', () => {
    expect(hasStaticOwnBottomUI({ pathname: '/call/groups.example%27g1', viewParam: null })).toBe(
      true
    );
  });

  // "Zum Kanal" from a call landing opens /groups/<pointer>: at 390 the FAB
  // and Termi's bubble sat on the composer's "Beitreten" (QA K-new-6).
  it('hides on a standalone channel chat (/groups/<pointer>)', () => {
    expect(hasStaticOwnBottomUI({ pathname: '/groups/groups.example%27g1', viewParam: null })).toBe(
      true
    );
  });

  it('keeps the FAB on the /groups directory itself', () => {
    expect(hasStaticOwnBottomUI({ pathname: '/groups', viewParam: null })).toBe(false);
    expect(hasStaticOwnBottomUI({ pathname: '/groups/', viewParam: null })).toBe(false);
  });

  it('stays visible on neutral routes/views', () => {
    expect(hasStaticOwnBottomUI({ pathname: '/settings', viewParam: null })).toBe(false);
    expect(hasStaticOwnBottomUI({ pathname: '/c/npub1abc', viewParam: 'calendar' })).toBe(false);
    expect(hasStaticOwnBottomUI({ pathname: '/c/messages', viewParam: null })).toBe(false);
  });
});

import { mobileDockVisible } from '../helpers/bottomUiVisibility.js';

describe('mobileDockVisible', () => {
  const on = { hasUser: true, pageOwnsBottomUI: false };

  it('shows the dock inside a community', () => {
    expect(mobileDockVisible({ ...on, pathname: '/c/npub1abc', viewParam: null })).toBe(true);
  });

  it('chat view hides the dock', () => {
    expect(mobileDockVisible({ ...on, pathname: '/c/npub1abc', viewParam: 'chat' })).toBe(false);
  });

  it('hides without a user and on the call landing', () => {
    expect(mobileDockVisible({ ...on, hasUser: false, pathname: '/c/', viewParam: null })).toBe(
      false
    );
    expect(mobileDockVisible({ ...on, pathname: '/call/x', viewParam: null })).toBe(false);
  });

  it('respects a page that owns its bottom UI (open DM thread)', () => {
    expect(
      mobileDockVisible({ ...on, pageOwnsBottomUI: true, pathname: '/c/messages', viewParam: null })
    ).toBe(false);
  });
});

describe('isGuestCallLanding', () => {
  const path = '/call/groups.example%27g1';

  it('hides the app chrome for a visitor without an account', () => {
    expect(isGuestCallLanding({ pathname: path, hasUser: false, isGuest: false })).toBe(true);
  });

  it('hides it for a call guest (a name-only account made by the link)', () => {
    expect(isGuestCallLanding({ pathname: path, hasUser: true, isGuest: true })).toBe(true);
  });

  it('keeps the app chrome for a logged-in account', () => {
    expect(isGuestCallLanding({ pathname: path, hasUser: true, isGuest: false })).toBe(false);
  });

  it('is never true off the call route', () => {
    expect(isGuestCallLanding({ pathname: '/c/inbox', hasUser: false, isGuest: false })).toBe(
      false
    );
  });
});
