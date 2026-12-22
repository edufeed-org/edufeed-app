<!--
  WebxdcAppPicker — modal opened by ChatComposer's "+" apps button. Two
  sections: "Empfohlen" (curatedApps, resolved from kind-1063 event refs —
  nevent or hex id — via a batched pool.request by id; first entry rendered
  in the prominent "Starten" style) and "Weitere Apps" (a one-shot discovery
  REQ across the educational relays for published kind-1063 webxdc apps,
  minus anything already curated — see the kind-1063-media skill's webxdc
  section). Discovery is OFF by default: a normal user sees only the
  deployment's curated apps (the pad); the "Weitere Apps" section and its
  REQ exist only when the per-user setting `webxdcShowAllApps` is on
  (Settings → Apps in channels) — dozens of foreign apps behind the "+" were
  noise (laoc, 2026-09-07). Picking a row hands the app back to the caller
  (GroupChat.shareApp), which mints a session and publishes the kind-9 share.
-->
<script>
  import { nip19 } from 'nostr-tools';
  import { pool, eventStore } from '$lib/stores/nostr-infrastructure.svelte';
  import { getEducationalRelays, getAllLookupRelays } from '$lib/helpers/relay-helper.js';
  import { WEBXDC_MIME, appFromFileEvent } from '$lib/webxdc/session-events.js';
  import { EMPTY, of, timer, concat } from 'rxjs';
  import { catchError, map, takeUntil, takeWhile, tap, toArray } from 'rxjs/operators';
  import * as m from '$lib/paraglide/messages';
  import { appSettings } from '$lib/stores/app-settings.svelte.js';

  /**
   * @typedef {{url: string, sha256: string, name: string, iconUrl: string}} XdcApp
   * @typedef {Object} Props
   * @property {string[]} curatedApps ordered kind-1063 event refs (nevent or hex id)
   * @property {(app: XdcApp) => void} onSelect
   * @property {() => void} onClose
   */

  /** @type {Props} */
  let { curatedApps, onSelect, onClose } = $props();

  /** @type {XdcApp[]} */
  let curated = $state.raw([]);
  let curatedLoading = $state(true);

  /** @type {XdcApp[]} */
  let discovered = $state.raw([]);
  let loading = $state(true);

  /** @param {string} ref @returns {{id: string, relays: string[]} | null} */
  function decodeRef(ref) {
    if (/^[0-9a-f]{64}$/i.test(ref)) return { id: ref.toLowerCase(), relays: [] };
    try {
      const decoded = nip19.decode(ref);
      if (decoded.type === 'nevent') {
        return { id: decoded.data.id, relays: decoded.data.relays || [] };
      }
    } catch (err) {
      console.warn(`WebxdcAppPicker: could not decode curated ref "${ref}"`, err);
    }
    return null;
  }

  $effect(() => {
    const refs = curatedApps ?? [];
    if (refs.length === 0) {
      curated = [];
      curatedLoading = false;
      return;
    }
    curatedLoading = true;
    const decoded = /** @type {Array<{id: string, relays: string[]}>} */ (
      refs.map(decodeRef).filter(Boolean)
    );
    if (decoded.length === 0) {
      curated = [];
      curatedLoading = false;
      return;
    }
    // Store first, network second: ids already in the EventStore need no REQ,
    // and the REQ for the rest ends as soon as every id has answered instead
    // of waiting for the slowest relay.
    /** @type {import('nostr-tools').NostrEvent[]} */
    const known = [];
    const missing = new Set(); // eslint-disable-line svelte/prefer-svelte-reactivity -- local bookkeeping
    for (const d of decoded) {
      const ev = eventStore.getEvent(d.id);
      if (ev) known.push(ev);
      else missing.add(d.id);
    }
    const relays = [...new Set([...getAllLookupRelays(), ...decoded.flatMap((d) => d.relays)])];
    const fetched =
      missing.size === 0
        ? of()
        : pool.request(relays, [{ ids: [...missing] }]).pipe(
            map((ev) => eventStore.add(ev) ?? ev),
            tap((ev) => missing.delete(ev.id)),
            takeWhile(() => missing.size > 0, true),
            takeUntil(timer(5000)),
            // applesauce v7 errors the request when every relay fails; the
            // already-known apps must still render.
            catchError(() => EMPTY)
          );
    const sub = concat(of(...known), fetched)
      .pipe(toArray())
      .subscribe((events) => {
        /** @type {Map<string, XdcApp>} */
        // eslint-disable-next-line svelte/prefer-svelte-reactivity
        const byId = new Map();
        for (const ev of events) {
          const app = appFromFileEvent(ev);
          if (app) byId.set(ev.id, app);
        }
        // Dedupe by sha256 (first occurrence — i.e. WEBXDC_APPS order —
        // wins): a duplicated ref, or two distinct curated events resolving
        // to the same file, would otherwise feed the keyed
        // {#each curated as app, i (app.sha256)} a repeated key and crash
        // the picker (each_key_duplicate). Mirrors the discovery path's
        // byHash dedupe below.
        /** @type {Set<string>} */
        // eslint-disable-next-line svelte/prefer-svelte-reactivity
        const seenHashes = new Set();
        /** @type {XdcApp[]} */
        const resolved = [];
        for (const d of decoded) {
          const app = byId.get(d.id);
          if (!app) {
            console.warn(`WebxdcAppPicker: could not resolve curated app "${d.id}"`);
            continue;
          }
          if (seenHashes.has(app.sha256)) continue;
          seenHashes.add(app.sha256);
          resolved.push(app);
        }
        curated = resolved;
        curatedLoading = false;
      });
    return () => sub.unsubscribe();
  });

  const showAllApps = $derived(appSettings.webxdcShowAllApps);

  $effect(() => {
    if (!showAllApps) {
      discovered = [];
      loading = false;
      return;
    }
    loading = true;
    const sub = pool
      .request(getEducationalRelays(), [{ kinds: [1063], '#m': [WEBXDC_MIME], limit: 50 }])
      .pipe(takeUntil(timer(3000)), toArray())
      .subscribe((events) => {
        // Plain Map, not SvelteMap: local to this one subscription callback,
        // never read reactively — only its final `.values()` snapshot escapes
        // into `discovered` ($state.raw) below.
        /** @type {Map<string, XdcApp>} */
        // eslint-disable-next-line svelte/prefer-svelte-reactivity
        const byHash = new Map();
        for (const ev of [...events].sort((a, b) => b.created_at - a.created_at)) {
          const app = appFromFileEvent(ev);
          if (app && !byHash.has(app.sha256)) byHash.set(app.sha256, app);
        }
        discovered = [...byHash.values()];
        loading = false;
      });
    return () => sub.unsubscribe();
  });

  const curatedHashes = $derived(new Set(curated.map((a) => a.sha256)));
  const discoveredFiltered = $derived(discovered.filter((a) => !curatedHashes.has(a.sha256)));
</script>

<div class="modal-open modal" data-testid="webxdc-app-picker">
  <div class="modal-box max-w-sm">
    <h3 class="text-lg font-bold">{m.webxdc_apps_pick_title()}</h3>

    <div class="mt-4 flex flex-col gap-1">
      {#if curated.length > 0}
        <p class="px-2 text-xs font-semibold tracking-wide uppercase opacity-60">
          {m.webxdc_apps_featured()}
        </p>
        {#each curated as app, i (app.sha256)}
          {#if i === 0}
            <button
              type="button"
              class="btn justify-start btn-primary"
              data-testid="webxdc-app-picker-featured"
              onclick={() => onSelect(app)}
            >
              {#if app.iconUrl}
                <img src={app.iconUrl} alt="" class="h-5 w-5 rounded" />
              {/if}
              <span class="flex-1 truncate text-left">{app.name}</span>
              <span class="text-xs">{m.webxdc_launch()}</span>
            </button>
          {:else}
            <button
              type="button"
              class="btn justify-start btn-ghost"
              data-testid="webxdc-app-picker-row"
              onclick={() => onSelect(app)}
            >
              {#if app.iconUrl}
                <img src={app.iconUrl} alt="" class="h-5 w-5 rounded" />
              {/if}
              {app.name}
            </button>
          {/if}
        {/each}
      {/if}

      {#if showAllApps && discoveredFiltered.length > 0}
        <p class="mt-2 px-2 text-xs font-semibold tracking-wide uppercase opacity-60">
          {m.webxdc_apps_discovered()}
        </p>
        {#each discoveredFiltered as app (app.sha256)}
          <button
            type="button"
            class="btn justify-start btn-ghost"
            data-testid="webxdc-app-picker-row"
            onclick={() => onSelect(app)}
          >
            {#if app.iconUrl}
              <img src={app.iconUrl} alt="" class="h-5 w-5 rounded" />
            {/if}
            {app.name}
          </button>
        {/each}
      {/if}

      {#if !loading && !curatedLoading && curated.length === 0 && discoveredFiltered.length === 0}
        <p class="px-2 py-4 text-center text-sm opacity-70">{m.webxdc_apps_none()}</p>
      {/if}
    </div>

    <div class="modal-action">
      <button type="button" class="btn btn-sm" onclick={onClose}>{m.webxdc_close()}</button>
    </div>
  </div>
</div>
