<script>
  import * as m from '$lib/paraglide/messages';
  import { nip19 } from 'nostr-tools';
  import { manager } from '$lib/stores/accounts.svelte';
  import { pool } from '$lib/stores/nostr-infrastructure.svelte';
  import { runtimeConfig } from '$lib/stores/config.svelte.js';
  import { modalStore } from '$lib/stores/modal.svelte.js';
  import { connectWithBunkerUrl } from '$lib/helpers/bunker-connection.js';
  import {
    activatePomegranateAccount,
    parseSecretKey,
    POMEGRANATE_CONNECT_TIMEOUT
  } from '$lib/helpers/pomegranate-account.js';
  import { getPublicKey } from 'nostr-tools/pure';
  import { downloadRecoveryFile } from '$lib/helpers/recoveryFile.js';
  import { markBackupDownloaded } from '$lib/stores/backup-flags.svelte.js';
  import { GoogleIcon } from '$lib/components/icons';
  import {
    startGoogleLogin,
    finishGoogleLogin,
    defaultThreshold,
    generateSecretKey
  } from '$lib/services/pomegranate.js';

  let { modalId } = $props();

  /** @type {'idle' | 'authenticating' | 'backup' | 'import' | 'creating' | 'connecting'} */
  let status = $state('idle');
  let errorMessage = $state('');
  let copied = $state(false);

  // Raw refs — Uint8Array must not be deep-proxied (see CLAUDE.md).
  let newSecretKey = $state.raw(/** @type {Uint8Array | null} */ (null));
  let newNsec = $state('');
  // an existing key the person pastes instead of taking the fresh one
  let importInput = $state('');
  let importPassword = $state('');
  /** @type {import('$lib/services/pomegranate.js').GoogleToken | null} */
  let token = $state.raw(null);

  const name = $derived(runtimeConfig.googleLogin?.label);
  const centralUrl = $derived(runtimeConfig.googleLogin?.centralUrl || '');
  const operatorUrls = $derived(runtimeConfig.googleLogin?.operatorUrls || []);

  $effect(() => {
    const dialog = /** @type {HTMLDialogElement} */ (document.getElementById(modalId));
    if (!dialog) return;
    const handleDialogClose = () => {
      if (modalStore.activeModal === 'googleLogin') {
        modalStore.closeModal();
      }
    };
    dialog.addEventListener('close', handleDialogClose);
    return () => dialog.removeEventListener('close', handleDialogClose);
  });

  /** @param {unknown} err */
  function surfaceError(err) {
    const name = /** @type {Error} */ (err)?.name || '';
    if (name === 'PomegranatePopupBlockedError') {
      errorMessage = m.auth_login_google_error_popup_blocked();
    } else if (name === 'PomegranatePopupClosedError') {
      errorMessage = m.auth_login_google_error_popup_closed();
    } else if (name === 'BunkerConnectTimeoutError') {
      errorMessage = m.auth_login_google_error_timeout();
    } else {
      errorMessage =
        /** @type {Error} */ (err)?.message || m.auth_login_google_error_generic({ name });
    }
    status = 'idle';
    console.warn('Google login failed:', err);
  }

  /** Popup must open from this click handler (user gesture). */
  async function start() {
    errorMessage = '';
    status = 'authenticating';
    try {
      const result = await startGoogleLogin(centralUrl, runtimeConfig.googleLogin?.provider);
      token = result.token;
      if (result.hasAccount) {
        await loginWithBunker(null);
      } else {
        newSecretKey = generateSecretKey();
        newNsec = nip19.nsecEncode(newSecretKey);
        status = 'backup';
      }
    } catch (err) {
      surfaceError(err);
    }
  }

  /**
   * Finish login. `config` is null for existing accounts, or the new-account
   * creation config. On success the account is registered through the normal
   * bunker path and tagged with the central URL.
   * @param {{ operators: string[], threshold: number, secretKey: Uint8Array } | null} config
   * @param {boolean} [imported] - the key is one the person already had
   */
  async function loginWithBunker(config, imported = false) {
    if (!token) return;
    status = config ? 'creating' : 'connecting';
    const isNew = !!config;
    const { bunkerUrl, central } = await finishGoogleLogin(centralUrl, token, config);
    status = 'connecting';
    const { signer, pubkey } = await connectWithBunkerUrl(bunkerUrl, {
      pool,
      timeout: POMEGRANATE_CONNECT_TIMEOUT
    });
    activatePomegranateAccount(manager, pubkey, signer, {
      central,
      bunkerUrl,
      replaceLocal: imported
    });
    newSecretKey = null;
    newNsec = '';
    importInput = '';
    importPassword = '';
    // an imported key already has a profile: the signup wizard would overwrite it
    if (isNew && !imported) {
      // Hand the fresh account to the signup wizard (profile → communities →
      // publish defaults). The wizard reads the active account (externalSignup).
      modalStore.transitionModal('googleLogin', 'signup', { externalSignup: true });
    } else {
      modalStore.closeModal();
    }
  }

  /** Create the account (backup step's Continue/Skip both land here). */
  async function createAccount() {
    if (!newSecretKey) return;
    errorMessage = '';
    try {
      await loginWithBunker({
        operators: operatorUrls,
        threshold: defaultThreshold(operatorUrls.length),
        secretKey: newSecretKey
      });
    } catch (err) {
      surfaceError(err);
    }
  }

  /** Create the account from a pasted key instead of the fresh one. */
  async function importAccount() {
    errorMessage = '';
    const secretKey = parseSecretKey(importInput, importPassword);
    if (!secretKey) {
      errorMessage = importInput.trim().startsWith('ncryptsec1')
        ? m.auth_login_private_key_error_decrypt_failed()
        : m.auth_login_private_key_error_invalid_format();
      return;
    }
    try {
      await loginWithBunker(
        {
          operators: operatorUrls,
          threshold: defaultThreshold(operatorUrls.length),
          secretKey
        },
        true
      );
    } catch (err) {
      surfaceError(err);
      status = 'import';
    }
  }

  async function copyNsec() {
    try {
      await navigator.clipboard.writeText(newNsec);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch (err) {
      console.warn('Clipboard write failed:', err);
    }
  }

  function downloadBackup() {
    if (!newSecretKey) return;
    const pubkey = getPublicKey(newSecretKey);
    downloadRecoveryFile({
      privateKey: newSecretKey,
      nsec: newNsec,
      npub: nip19.npubEncode(pubkey),
      appName: runtimeConfig.appName || 'Edufeed'
    });
    markBackupDownloaded(pubkey);
  }
</script>

<dialog id={modalId} class="modal">
  <div class="modal-box">
    <h1 class="text-lg font-bold">{m.auth_login_google_title({ name })}</h1>

    {#if status === 'idle'}
      <p class="py-4">{m.auth_login_google_intro({ name })}</p>
      {#if errorMessage}
        <div class="mb-4 alert alert-error"><span class="text-sm">{errorMessage}</span></div>
      {/if}
      <button data-testid="google-login-start" class="btn w-full btn-primary" onclick={start}>
        {#if runtimeConfig.googleLogin?.provider === 'google'}<GoogleIcon />{/if}
        {m.auth_login_google_start({ name })}
      </button>
    {:else if status === 'backup'}
      <div class="space-y-4 py-4" data-testid="google-backup-step">
        <h2 class="font-semibold">{m.auth_login_google_backup_title()}</h2>
        <p class="text-sm opacity-80">{m.auth_login_google_backup_description()}</p>
        <div class="flex items-center gap-2">
          <input
            class="input-bordered input w-full font-mono text-xs"
            readonly
            value={newNsec}
            data-testid="google-backup-nsec"
          />
          <button class="btn btn-sm" onclick={copyNsec}>
            {copied ? m.auth_login_google_backup_copied() : m.auth_login_google_backup_copy()}
          </button>
        </div>
        <button class="btn w-full btn-outline" onclick={downloadBackup}>
          {m.auth_login_google_backup_download()}
        </button>
        {#if errorMessage}
          <div class="alert alert-error"><span class="text-sm">{errorMessage}</span></div>
        {/if}
        <div class="flex justify-end gap-2">
          <button data-testid="google-backup-skip" class="btn btn-ghost" onclick={createAccount}>
            {m.auth_login_google_backup_skip()}
          </button>
          <button
            data-testid="google-backup-continue"
            class="btn btn-primary"
            onclick={createAccount}
          >
            {m.auth_login_google_backup_continue()}
          </button>
        </div>
        <button
          data-testid="google-import-toggle"
          class="btn w-full btn-ghost btn-sm"
          onclick={() => ((errorMessage = ''), (status = 'import'))}
        >
          {m.auth_login_google_import_toggle()}
        </button>
      </div>
    {:else if status === 'import'}
      <form
        class="space-y-4 py-4"
        data-testid="google-import-step"
        onsubmit={(e) => (e.preventDefault(), importAccount())}
      >
        <h2 class="font-semibold">{m.auth_login_google_import_toggle()}</h2>
        <p class="text-sm opacity-80">{m.auth_login_google_import_description({ name })}</p>
        <input
          class="input-bordered input w-full font-mono text-xs"
          type="password"
          autocomplete="off"
          placeholder="nsec1… / ncryptsec1…"
          aria-label={m.auth_login_google_import_toggle()}
          bind:value={importInput}
          oninput={() => (errorMessage = '')}
          data-testid="google-import-key"
        />
        {#if importInput.trim().startsWith('ncryptsec1')}
          <input
            class="input-bordered input w-full"
            type="password"
            autocomplete="off"
            placeholder={m.auth_login_private_key_password_placeholder()}
            aria-label={m.auth_login_private_key_password_label()}
            bind:value={importPassword}
            data-testid="google-import-password"
          />
        {/if}
        {#if errorMessage}
          <div class="alert alert-error" role="alert">
            <span class="text-sm">{errorMessage}</span>
          </div>
        {/if}
        <div class="flex justify-end gap-2">
          <button
            type="button"
            class="btn btn-ghost"
            onclick={() => ((errorMessage = ''), (status = 'backup'))}
          >
            {m.common_back()}
          </button>
          <button
            type="submit"
            data-testid="google-import-submit"
            class="btn btn-primary"
            disabled={!importInput.trim()}
          >
            {m.auth_login_google_import_submit()}
          </button>
        </div>
      </form>
    {:else}
      <div class="flex flex-col items-center gap-3 py-8" data-testid="google-login-progress">
        <span class="loading loading-lg loading-spinner"></span>
        <span class="text-sm opacity-80">
          {#if status === 'authenticating'}{m.auth_login_google_status_authenticating({ name })}
          {:else if status === 'creating'}{m.auth_login_google_status_creating()}
          {:else}{m.auth_login_google_status_connecting()}{/if}
        </span>
      </div>
    {/if}

    <div class="modal-action">
      <form method="dialog">
        <button class="btn">{m.common_close()}</button>
      </form>
    </div>
  </div>
</dialog>
