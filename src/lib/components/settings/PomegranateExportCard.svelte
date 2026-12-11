<script>
  import * as m from '$lib/paraglide/messages';
  import { manager } from '$lib/stores/accounts.svelte';
  import { runtimeConfig } from '$lib/stores/config.svelte.js';
  import {
    startRecovery,
    recoverShard,
    aggregateNsec,
    PomegranatePubkeyMismatchError
  } from '$lib/services/pomegranate.js';

  let activeAccount = $state(/** @type {any} */ (null));
  $effect(() => {
    const sub = manager.active$.subscribe((account) => {
      activeAccount = account;
      // Reset any in-progress recovery when the account switches.
      recovery = null;
      shards = [];
      nsec = '';
      errorMessage = '';
      busy = false;
      copied = false;
    });
    return () => sub.unsubscribe();
  });

  const central = $derived(activeAccount?.metadata?.pomegranateCentral || '');
  // shortcut: assumes the account's central is the configured one, store the provider on the account when deployments mix centrals
  const provider = $derived(runtimeConfig.googleLogin?.provider);
  const name = $derived(runtimeConfig.googleLogin?.label);
  // shortcut: this is the app's own signing address, so it can't be revoked separately; create one profile per app when people need to revoke
  const bunker = $derived(activeAccount?.metadata?.pomegranateBunker || '');
  let bunkerCopied = $state(false);

  /** @type {{ token: any, account: import('$lib/services/pomegranate.js').PomegranateAccount } | null} */
  let recovery = $state.raw(null);
  /** @type {string[]} */
  let shards = $state.raw([]);
  let nsec = $state('');
  let errorMessage = $state('');
  let busy = $state(false);
  let copied = $state(false);

  /** Each recover step opens ONE popup (user gesture per operator). */
  async function step() {
    if (busy) return;
    errorMessage = '';
    busy = true;
    try {
      if (!recovery) {
        recovery = await startRecovery(central, activeAccount.pubkey, provider);
        busy = false;
        return;
      }
      const operator = recovery.account.operators[shards.length];
      const shard = await recoverShard(operator, provider);
      shards = [...shards, shard];
      if (shards.length >= recovery.account.threshold) {
        nsec = aggregateNsec(shards, activeAccount.pubkey);
      }
    } catch (err) {
      errorMessage =
        err instanceof PomegranatePubkeyMismatchError
          ? m.settings_pomegranate_error_mismatch({ name })
          : /** @type {Error} */ (err)?.message || String(err);
    } finally {
      busy = false;
    }
  }

  async function copyBunker() {
    try {
      await navigator.clipboard.writeText(bunker);
      bunkerCopied = true;
      setTimeout(() => (bunkerCopied = false), 2000);
    } catch (err) {
      console.warn('Clipboard write failed:', err);
    }
  }

  async function copyNsec() {
    try {
      await navigator.clipboard.writeText(nsec);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch (err) {
      console.warn('Clipboard write failed:', err);
    }
  }
</script>

{#if central}
  <div class="card mt-6 bg-base-100 shadow-xl" data-testid="pomegranate-export-card">
    <div class="card-body">
      <h2 class="mb-2 card-title text-2xl">{m.settings_pomegranate_title({ name })}</h2>
      <p class="mb-6 text-base-content/70">{m.settings_pomegranate_description({ name })}</p>

      {#if errorMessage}
        <div class="alert alert-error"><span class="text-sm">{errorMessage}</span></div>
      {/if}

      {#if nsec}
        <div class="flex items-center gap-2">
          <input
            class="input-bordered input w-full font-mono text-xs"
            readonly
            value={nsec}
            data-testid="pomegranate-nsec"
          />
          <button class="btn btn-sm" onclick={copyNsec}>
            {copied ? m.settings_pomegranate_copied() : m.settings_pomegranate_copy()}
          </button>
        </div>
      {:else}
        <button
          class="btn w-fit btn-outline"
          data-testid="pomegranate-export-step"
          disabled={busy}
          onclick={step}
        >
          {#if busy}<span class="loading loading-sm loading-spinner"></span>{/if}
          {#if !recovery}
            {m.settings_pomegranate_export_button()}
          {:else}
            {m.settings_pomegranate_next_shard({
              current: shards.length + 1,
              needed: recovery.account.threshold
            })}
          {/if}
        </button>
      {/if}

      {#if bunker}
        <h3 class="mt-8 mb-1 text-lg font-semibold">{m.settings_pomegranate_bunker_title()}</h3>
        <p class="mb-3 text-base-content/70">{m.settings_pomegranate_bunker_description()}</p>
        <div class="flex items-center gap-2">
          <input
            class="input-bordered input w-full font-mono text-xs"
            type="password"
            readonly
            value={bunker}
            aria-label={m.settings_pomegranate_bunker_title()}
            data-testid="pomegranate-bunker"
          />
          <button class="btn btn-sm" data-testid="pomegranate-bunker-copy" onclick={copyBunker}>
            {bunkerCopied ? m.settings_pomegranate_copied() : m.settings_pomegranate_bunker_copy()}
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}
