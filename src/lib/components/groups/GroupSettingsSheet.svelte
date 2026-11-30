<!--
  GroupSettingsSheet — Task 8. Admin-only: edit the group's kind-39000
  metadata (via a single 9002) and delete the group (9008, two-step confirm).

  Prefill: name/about/picture come from applesauce's parsed `metadata`
  (may be null). The public/open toggles read the RAW `metadataEvent` tags
  instead — applesauce's parser reads an older NIP-29 draft's inverse tags
  (see the comment on `metadataEvent` in GroupChat.svelte), so trusting
  `metadata.isPublic`/`isOpen` would silently invert the toggles.

  Openness is stated by the ABSENCE of `private`/`closed`, the same rule
  channel-access.js reads: the pyramid relay's 39000 for a world-open group
  carries neither `public` nor `open` (verified live — only d + restricted).
  Reading tag PRESENCE here showed such a group as unchecked, and since
  metadataTags() emits `private`+`closed` for false toggles, saving a mere
  description edit silently privatized it (issue c4f081fb, laoc 2026-09-01).
-->
<script>
  import {
    buildEditGroupMetadataTemplate,
    buildDeleteGroupTemplate,
    publishToGroupRelay
  } from '$lib/groups/group-management.js';
  import { pool } from '$lib/stores/nostr-infrastructure.svelte';
  import { useActiveUser } from '$lib/stores/accounts.svelte';
  import { hasLivekitTag, probeRelayAvSupport } from '$lib/groups/livekit.js';
  import { showToast } from '$lib/helpers/toast';
  import * as m from '$lib/paraglide/messages';

  /**
   * @type {{
   *   pointer: {id: string, relay: string},
   *   metadata: any,
   *   metadataEvent: any,
   *   onClose: () => void,
   *   onDeleted: () => void
   * }}
   */
  let { pointer, metadata, metadataEvent, onClose, onDeleted } = $props();

  const getActiveUser = useActiveUser();

  // Deliberate one-time prefill from props, not a live derivation: the form
  // owns its own draft state once opened, so it doesn't reset while the
  // admin is typing if a fresher metadata event lands from the relay.
  // svelte-ignore state_referenced_locally
  let name = $state(metadata?.name ?? '');
  // svelte-ignore state_referenced_locally
  let about = $state(metadata?.about ?? '');
  // svelte-ignore state_referenced_locally
  let picture = $state(metadata?.picture ?? '');
  // svelte-ignore state_referenced_locally
  let isPublic = $state(
    !metadataEvent?.tags?.some((/** @type {string[]} */ t) => t[0] === 'private')
  );
  // svelte-ignore state_referenced_locally
  let isOpen = $state(!metadataEvent?.tags?.some((/** @type {string[]} */ t) => t[0] === 'closed'));
  // Hidden reads tag PRESENCE — the fork's 39000 carries a bare `hidden`
  // (nip29 Group.ToMetadataEvent), and unlike private/closed there is no
  // absence-means-open ambiguity: no tag = listed. One-way: NIP-29 defines
  // no un-hide tag, so once hidden the checkbox locks. Every save of a
  // hidden room must RE-state the tag — a spec-literal relay treats a 9002
  // without it as un-hiding.
  // svelte-ignore state_referenced_locally
  const wasHidden = !!metadataEvent?.tags?.some((/** @type {string[]} */ t) => t[0] === 'hidden');
  let isHidden = $state(wasHidden);
  // NIP-29 AV space (bare `livekit` tag): presence-read like `hidden`, but
  // NOT one-way — absence on a 9002 switches it off (pyramid overwrites the
  // flag from whatever the edit carries), so every save restates the
  // current toggle. The toggle is offered when the relay mints tokens
  // (probe 204) OR the group already has the tag: a probe hiccup must not
  // hide an enabled flag the admin then cannot see or keep.
  // svelte-ignore state_referenced_locally
  const wasLivekit = hasLivekitTag(metadataEvent);
  let livekit = $state(wasLivekit);
  let avSupported = $state(false);
  $effect(() => {
    let alive = true;
    probeRelayAvSupport(pointer.relay).then((supported) => {
      if (alive) avSupported = supported;
    });
    return () => {
      alive = false;
    };
  });
  // NIP-29 Subgroups: a 9002 with no `parent` tag DETACHES the group
  // (promotes it back to root) — read the existing tag off the raw event so
  // every save preserves it verbatim. No UI to change/detach it here. Same
  // one-time-prefill deliberateness as isPublic/isOpen above.
  // svelte-ignore state_referenced_locally
  const existingParent = metadataEvent?.tags?.find(
    (/** @type {string[]} */ t) => t[0] === 'parent'
  )?.[1];

  let busy = $state(false);
  let confirmingDelete = $state(false);

  async function save() {
    const user = getActiveUser();
    if (!user) return;
    busy = true;
    try {
      await publishToGroupRelay(
        pool.relay(pointer.relay),
        buildEditGroupMetadataTemplate(
          pointer.id,
          {
            name,
            about,
            picture,
            isPublic,
            isOpen,
            isHidden,
            livekit,
            parent: existingParent
          },
          metadataEvent?.tags ?? []
        ),
        user
      );
      showToast(m.groups_settings_saved(), 'success');
      onClose();
    } catch (err) {
      console.error('groups: settings save failed', err);
      showToast(m.groups_settings_save_failed(), 'error');
    } finally {
      busy = false;
    }
  }

  function requestDelete() {
    confirmingDelete = true;
  }

  async function confirmDelete() {
    const user = getActiveUser();
    if (!user) return;
    busy = true;
    try {
      await publishToGroupRelay(
        pool.relay(pointer.relay),
        buildDeleteGroupTemplate(pointer.id),
        user
      );
      showToast(m.groups_settings_deleted(), 'success');
      onDeleted();
      onClose();
    } catch (err) {
      console.error('groups: settings delete failed', err);
      showToast(m.groups_settings_delete_failed(), 'error');
    } finally {
      busy = false;
    }
  }
</script>

<div class="modal-open modal" role="dialog">
  <div class="modal-box max-w-md">
    <button class="btn absolute top-3 right-3 btn-circle btn-ghost btn-sm" onclick={onClose}
      >✕</button
    >
    <h3 class="text-lg font-extrabold">{m.groups_settings_title()}</h3>

    <div class="mt-3 flex flex-col gap-3">
      <label class="form-control">
        <span class="label-text text-xs">{m.groups_create_name_label()}</span>
        <input
          type="text"
          class="input-bordered input input-sm"
          data-testid="group-edit-name"
          bind:value={name}
          disabled={busy}
        />
      </label>
      <label class="form-control">
        <span class="label-text text-xs">{m.groups_create_about_label()}</span>
        <textarea
          class="textarea-bordered textarea textarea-sm"
          data-testid="group-edit-about"
          bind:value={about}
          disabled={busy}
        ></textarea>
      </label>
      <label class="form-control">
        <span class="label-text text-xs">{m.groups_create_picture_label()}</span>
        <input
          type="text"
          class="input-bordered input input-sm"
          data-testid="group-edit-picture"
          bind:value={picture}
          disabled={busy}
        />
      </label>
      <label class="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          class="checkbox checkbox-sm"
          data-testid="group-edit-public"
          bind:checked={isPublic}
          disabled={busy}
        />
        {m.groups_create_public_toggle()}
      </label>
      <label class="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          class="checkbox checkbox-sm"
          data-testid="group-edit-open"
          bind:checked={isOpen}
          disabled={busy}
        />
        {m.groups_create_open_toggle()}
      </label>
      <label class="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          class="checkbox checkbox-sm"
          data-testid="group-edit-hidden"
          bind:checked={isHidden}
          disabled={busy || wasHidden}
        />
        {m.groups_create_hidden_toggle()}
      </label>
      {#if isHidden}
        <p class="text-xs text-base-content/60">{m.groups_settings_hidden_permanent()}</p>
      {/if}
      {#if avSupported || wasLivekit}
        <label class="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            class="checkbox checkbox-sm"
            data-testid="group-edit-livekit"
            bind:checked={livekit}
            disabled={busy}
          />
          {m.groups_livekit_toggle()}
        </label>
        <p class="text-xs text-base-content/60">{m.groups_livekit_hint()}</p>
      {/if}

      <button
        type="button"
        class="btn btn-sm btn-primary"
        data-testid="group-edit-save"
        disabled={busy}
        onclick={save}
      >
        {m.groups_settings_save()}
      </button>
    </div>

    <div class="mt-6 border-t border-base-300 pt-3">
      {#if confirmingDelete}
        <p class="mb-2 text-xs text-error">{m.groups_settings_delete_confirm()}</p>
        <button
          type="button"
          class="btn btn-sm btn-error"
          data-testid="group-delete-confirm"
          disabled={busy}
          onclick={confirmDelete}
        >
          {m.groups_settings_delete()}
        </button>
      {:else}
        <button
          type="button"
          class="btn text-error btn-outline btn-sm"
          data-testid="group-delete"
          disabled={busy}
          onclick={requestDelete}
        >
          {m.groups_settings_delete()}
        </button>
      {/if}
    </div>
  </div>
</div>
