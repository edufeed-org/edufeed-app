// @ts-nocheck
/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/svelte';
import { BehaviorSubject } from 'rxjs';

const active$ = new BehaviorSubject(null);
// read via a getter: vi.mock factories are hoisted above this const
vi.mock('$lib/stores/accounts.svelte', () => ({
  manager: {
    get active$() {
      return active$;
    }
  }
}));
vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({ pool: {} }));
vi.mock('$lib/stores/config.svelte.js', () => ({
  runtimeConfig: {
    googleLogin: {
      enabled: true,
      provider: 'oidc',
      label: 'edufeed',
      centralUrl: 'https://central.test',
      operatorUrls: ['https://op1.test', 'https://op2.test', 'https://op3.test']
    }
  }
}));
const service = vi.hoisted(() => ({
  startGoogleLogin: vi.fn(),
  finishGoogleLogin: vi.fn(),
  defaultThreshold: () => 2
}));
vi.mock('$lib/services/pomegranate.js', () => service);
const bunker = vi.hoisted(() => ({ connectWithBunkerUrl: vi.fn() }));
vi.mock('$lib/helpers/bunker-connection.js', () => bunker);
const helper = vi.hoisted(() => ({
  activatePomegranateAccount: vi.fn(),
  POMEGRANATE_CONNECT_TIMEOUT: 60000
}));
vi.mock('$lib/helpers/pomegranate-account.js', () => helper);
// A plain object mock — a Proxy-based mock crashes under this repo's Vitest 4.
vi.mock('$lib/paraglide/messages', () => ({
  settings_pomegranate_import_title: () => 'title',
  settings_pomegranate_import_description: () => 'description',
  settings_pomegranate_import_caveats: () => 'caveats',
  settings_pomegranate_import_button: () => 'button',
  settings_pomegranate_error_mismatch: () => 'mismatch'
}));

import PomegranateImportCard from '../settings/PomegranateImportCard.svelte';

const key = new Uint8Array(32).fill(7);
const local = { pubkey: 'a'.repeat(64), type: 'nsec', signer: { key } };

describe('PomegranateImportCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    active$.next(local);
    service.finishGoogleLogin.mockResolvedValue({ bunkerUrl: 'bunker://x', central: 'c' });
  });

  it('only shows for accounts whose key is in this browser', () => {
    active$.next({ pubkey: 'a'.repeat(64), type: 'nostr-connect' });
    const { queryByTestId } = render(PomegranateImportCard);
    expect(queryByTestId('pomegranate-import-card')).toBeNull();
  });

  it('splits the local key and swaps the account', async () => {
    service.startGoogleLogin.mockResolvedValue({ token: 't', hasAccount: false });
    bunker.connectWithBunkerUrl.mockResolvedValue({ signer: {}, pubkey: local.pubkey });
    const { getByTestId } = render(PomegranateImportCard);
    await fireEvent.click(getByTestId('pomegranate-import-start'));
    await waitFor(() => expect(helper.activatePomegranateAccount).toHaveBeenCalled());
    expect(service.startGoogleLogin).toHaveBeenCalledWith('https://central.test', 'oidc');
    expect(service.finishGoogleLogin.mock.calls[0][2]).toMatchObject({
      threshold: 2,
      secretKey: key
    });
    expect(helper.activatePomegranateAccount.mock.calls[0][3]).toMatchObject({
      replaceLocal: true
    });
  });

  it('keeps the local key when the login already holds a different key', async () => {
    service.startGoogleLogin.mockResolvedValue({ token: 't', hasAccount: true });
    bunker.connectWithBunkerUrl.mockResolvedValue({ signer: {}, pubkey: 'b'.repeat(64) });
    const { getByTestId, findByRole } = render(PomegranateImportCard);
    await fireEvent.click(getByTestId('pomegranate-import-start'));
    expect((await findByRole('alert')).textContent).toContain('mismatch');
    expect(service.finishGoogleLogin.mock.calls[0][2]).toBeNull();
    expect(helper.activatePomegranateAccount).not.toHaveBeenCalled();
  });
});
