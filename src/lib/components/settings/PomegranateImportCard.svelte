<script>
  import * as m from '$lib/paraglide/messages';
  import { manager } from '$lib/stores/accounts.svelte';
  import { pool } from '$lib/stores/nostr-infrastructure.svelte';
  import { runtimeConfig } from '$lib/stores/config.svelte.js';
  import { connectWithBunkerUrl } from '$lib/helpers/bunker-connection.js';
  import {
    activatePomegranateAccount,
    POMEGRANATE_CONNECT_TIMEOUT
  } from '$lib/helpers/pomegranate-account.js';
  import {
    startGoogleLogin,
    finishGoogleLogin,
    defaultThreshold
  } from '$lib/services/pomegranate.js';

  let activeAccount = $state.raw(/** @type {any} */ (null));
  $effect(() => {
    const sub = manager.active$.subscribe((account) => (activeAccount = account));
    return () => sub.unsubscribe();
  });

  const config = $derived(runtimeConfig.googleLogin);
  const name = $derived(config?.label);
  let busy = $state(false);
  let errorMessage = $state('');

  /** Moves the local key to the operators. The popup must open from this click (user gesture). */
  async function move() {
    const local = activeAccount;
    const secretKey = local?.signer?.key;
    if (busy || !(secretKey instanceof Uint8Array)) return;
    errorMessage = '';
    busy = true;
    try {
      const { token, hasAccount } = await startGoogleLogin(config.centralUrl, config.provider);
      // an account that already exists is only accepted below if it holds this very key
      const { bunkerUrl, central } = await finishGoogleLogin(
        config.centralUrl,
        token,
        hasAccount
          ? null
          : {
              operators: config.operatorUrls,
              threshold: defaultThreshold(config.operatorUrls.length),
              secretKey
            }
      );
      const { signer, pubkey } = await connectWithBunkerUrl(bunkerUrl, {
        pool,
        timeout: POMEGRANATE_CONNECT_TIMEOUT
      });
      if (pubkey !== local.pubkey) {
        await signer.close?.();
        throw new Error(m.settings_pomegranate_error_mismatch({ name }));
      }
      activatePomegranateAccount(manager, pubkey, signer, {
        central,
        bunkerUrl,
        replaceLocal: true
      });
    } catch (err) {
      errorMessage =
        /** @type {Error} */ (err)?.name === 'BunkerConnectTimeoutError'
          ? m.auth_login_google_error_timeout()
          : /** @type {Error} */ (err)?.message || String(err);
    } finally {
      busy = false;
    }
  }
</script>

{#if config?.enabled && activeAccount?.type === 'nsec'}
  <div class="card mb-6 bg-base-100 shadow-xl" data-testid="pomegranate-import-card">
    <div class="card-body">
      <h2 class="card-title text-2xl">{m.settings_pomegranate_import_title({ name })}</h2>
      <p class="text-base-content/70">{m.settings_pomegranate_import_description({ name })}</p>
      <p class="mb-4 text-sm text-base-content/70">
        {m.settings_pomegranate_import_caveats({ name })}
      </p>
      {#if errorMessage}
        <div class="mb-4 alert alert-error" role="alert">
          <span class="text-sm">{errorMessage}</span>
        </div>
      {/if}
      <div>
        <button
          class="btn btn-outline"
          data-testid="pomegranate-import-start"
          disabled={busy}
          onclick={move}
        >
          {#if busy}<span class="loading loading-sm loading-spinner"></span>{/if}
          {m.settings_pomegranate_import_button()}
        </button>
      </div>
    </div>
  </div>
{/if}
