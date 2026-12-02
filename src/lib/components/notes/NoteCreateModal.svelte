<!--
  NoteCreateModal — compose and publish a kind 1 short text note (issue #36).
  Write/Preview tabs, paste-a-reference insertion (nostr: URIs render as
  embedded cards in the feed), optional community h-tag targeting.
-->

<script>
  import { tick, untrack } from 'svelte';
  import { NoteFactory } from 'applesauce-common/factories';
  import { getDisplayName } from 'applesauce-core/helpers';
  import { modalStore } from '$lib/stores/modal.svelte.js';
  import { finalizeDraft } from '$lib/helpers/event-factory.js';
  import { publishEvent } from '$lib/services/publish-service.js';
  import { useActiveUser } from '$lib/stores/accounts.svelte.js';
  import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
  import { useJoinedCommunitiesList } from '$lib/stores/joined-communities-list.svelte.js';
  import { useProfileMap } from '$lib/stores/profile-map.svelte.js';
  import {
    parseReferenceToken,
    buildReferenceUri,
    insertReferenceIntoContent
  } from '$lib/helpers/noteReferences.js';
  import { pTagPubkeys } from '$lib/helpers/mention-autocomplete.js';
  import NostrContentRenderer from '$lib/components/shared/NostrContentRenderer.svelte';
  import ComposerInput from '$lib/components/shared/ComposerInput.svelte';
  import LicensedImageInput from '$lib/components/shared/LicensedImageInput.svelte';
  import ImageWithFallback from '$lib/components/shared/ImageWithFallback.svelte';
  import LicenseBadge from '$lib/components/shared/LicenseBadge.svelte';
  import { CloseIcon } from '$lib/components/icons';
  import {
    insertImageUrl,
    removeImageUrl,
    imagesInText,
    noteImetaTags
  } from '$lib/helpers/noteImages.js';
  import ProtectedToggle from '$lib/components/shared/ProtectedToggle.svelte';
  import { announceProtectedPublish } from '$lib/helpers/protected-publish-feedback.js';
  import * as m from '$lib/paraglide/messages';

  /**
   * @typedef {Object} Props
   * @property {string} [communityPubkey]
   */
  /** @type {Props} */
  let { communityPubkey = '' } = $props();

  const getActiveUser = useActiveUser();

  let content = $state('');
  /** @type {'write' | 'preview'} */
  let activeTab = $state('write');
  let referenceInput = $state('');
  let referenceError = $state('');
  let isSubmitting = $state(false);
  let submitError = $state('');
  let community = $state(untrack(() => communityPubkey));
  // NIP-70: off by default — a protected note reaches only relays that
  // authenticate the author, i.e. fewer readers.
  let isProtected = $state(false);

  // Images picked in this dialog, each with its kind 1063 license
  // attestation. The URL lives in the text; an image counts only while its
  // URL is still there.
  /** @type {import('$lib/helpers/noteImages.js').NoteImage[]} */
  let images = $state.raw([]);
  const shownImages = $derived(imagesInText(content, images));
  /** @type {{ getSelection: () => { start: number, end: number } } | undefined} */
  let composer = $state();
  // Where the cursor was when "choose image" was pressed: the chooser and
  // the license dialog take the selection away before the image arrives.
  /** @type {number | undefined} */
  let imageCaret;
  // Bumped after every pick: remounts the image field so it starts empty.
  let imageFieldKey = $state(0);

  /** @param {{ url: string, licenseEvent: any }} picked */
  async function addImage(picked) {
    if (!images.some((i) => i.url === picked.url)) {
      images = [...images, { url: picked.url, license: picked.licenseEvent }];
    }
    if (!content.includes(picked.url)) {
      content = insertImageUrl(content, picked.url, imageCaret);
    }
    imageCaret = undefined;
    await tick(); // let the license dialog finish closing before the remount
    imageFieldKey++;
  }

  const canSubmit = $derived(content.trim().length > 0 && !isSubmitting);

  // Fresh object per derive so applesauce's Symbol-keyed parse cache stays
  // correct. Only built while the preview tab is active.
  const previewEvent = $derived.by(() => {
    if (activeTab !== 'preview') return null;
    return {
      kind: 1,
      content,
      tags: noteImetaTags(content, images),
      pubkey: getActiveUser()?.pubkey ?? '',
      created_at: Math.floor(Date.now() / 1000),
      id: '',
      sig: ''
    };
  });

  const getJoinedCommunities = useJoinedCommunitiesList();
  let communities = $derived(getJoinedCommunities());
  // + the author, for the license dialog's "I created this" credit
  const getProfileMap = useProfileMap(() => {
    const own = getActiveUser()?.pubkey;
    return own ? [...communities, own] : communities;
  });
  let profileMap = $derived(getProfileMap());
  let communityPubkeys = $derived(
    communityPubkey && !communities.includes(communityPubkey)
      ? [communityPubkey, ...communities]
      : communities
  );

  function insertReference() {
    const token = parseReferenceToken(referenceInput);
    if (!token) {
      referenceError = m.note_create_modal_reference_invalid();
      return;
    }
    content = insertReferenceIntoContent(content, buildReferenceUri(token));
    referenceInput = '';
    referenceError = '';
  }

  async function handleSubmit() {
    if (!canSubmit) return;
    const activeUser = getActiveUser();
    if (!activeUser) {
      submitError = m.note_create_modal_error_login();
      return;
    }

    isSubmitting = true;
    submitError = '';

    try {
      /** @type {any | null} */
      let communityEvent = null;
      if (community) {
        communityEvent = eventStore.getReplaceable(10222, community) || null;
      }

      const draft = await finalizeDraft(NoteFactory.create(content.trim()));
      draft.tags.push(...noteImetaTags(content, images));

      // NoteFactory doesn't add h-tags; append for community targeting.
      if (community) draft.tags.push(['h', community]);
      if (isProtected) draft.tags.push(['-']);

      const signed = await activeUser.signer.signEvent(draft);

      eventStore.add(signed);
      // Mentioned users (p tags from nostr:npub references) get the note on
      // their read relays too.
      const result = await publishEvent(signed, pTagPubkeys(signed), { communityEvent });
      if (!result.success) {
        submitError =
          isProtected && result.relays.length === 0
            ? m.protected_publish_no_relays()
            : m.note_create_modal_error_publish();
        return;
      }
      content = '';
      images = [];
      modalStore.closeModal();
      if (isProtected) {
        // After the dialog has gone: showToast appends into an open <dialog>
        // (top layer), so a toast raised before closing vanishes with it.
        await tick();
        announceProtectedPublish({
          status: 'success',
          done: true,
          acceptedRelays: result.acceptedRelays ?? [],
          totalRelays: result.relays.length
        });
      }
      // No goto — the feed's EventStore subscription already shows the note.
    } catch (err) {
      submitError = /** @type {any} */ (err)?.message ?? String(err);
    } finally {
      isSubmitting = false;
    }
  }
</script>

<dialog open class="modal-open modal">
  <div class="modal-box max-w-xl">
    <h3 class="mb-4 text-lg font-bold">{m.note_create_modal_title()}</h3>

    <!-- Write / Preview tabs -->
    <div role="tablist" class="tabs-border mb-2 tabs">
      <button
        role="tab"
        class="tab {activeTab === 'write' ? 'tab-active' : ''}"
        data-testid="note-tab-write"
        onclick={() => (activeTab = 'write')}
      >
        {m.article_editor_tab_write()}
      </button>
      <button
        role="tab"
        class="tab {activeTab === 'preview' ? 'tab-active' : ''}"
        data-testid="note-tab-preview"
        onclick={() => (activeTab = 'preview')}
      >
        {m.article_editor_tab_preview()}
      </button>
    </div>

    {#if activeTab === 'write'}
      <ComposerInput
        bind:this={composer}
        bind:value={content}
        multiline
        submitOnEnter={false}
        placement="caret"
        minHeight="7rem"
        class="textarea-bordered textarea w-full"
        placeholder={m.note_create_modal_content_placeholder()}
        testid="note-content-input"
      />
    {:else}
      <div
        class="min-h-32 rounded-lg border border-base-300 bg-base-200/30 p-3"
        data-testid="note-preview-pane"
      >
        {#if content.trim() && previewEvent}
          <NostrContentRenderer event={previewEvent} />
        {:else}
          <p class="text-sm text-base-content/50">{m.note_create_modal_preview_empty()}</p>
        {/if}
      </div>
    {/if}

    <!-- Images: every upload goes through the license dialog -->
    <div class="mt-3">
      {#if shownImages.length > 0}
        <ul class="mb-2 flex flex-wrap gap-2">
          {#each shownImages as image (image.url)}
            <li data-testid="note-image-thumb">
              <div class="relative h-20 w-20">
                <ImageWithFallback
                  src={image.url}
                  alt=""
                  size="card"
                  fallbackType="generic"
                  class="h-20 w-20 rounded-lg object-cover"
                />
                <button
                  type="button"
                  class="btn absolute top-1 right-1 btn-circle btn-xs"
                  aria-label={m.common_remove()}
                  data-testid="note-image-remove"
                  onclick={() => (content = removeImageUrl(content, image.url))}
                >
                  <CloseIcon class_="h-3 w-3" />
                </button>
              </div>
              {#if image.license}
                <LicenseBadge licenseEvent={image.license} class="mt-1 block text-xs" />
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      <!-- capture: before the button's own click moves the focus -->
      <div onpointerdowncapture={() => (imageCaret = composer?.getSelection().start)}>
        {#key imageFieldKey}
          <LicensedImageInput
            urlInput={false}
            onadd={addImage}
            activeUserDisplayName={getDisplayName(profileMap.get(getActiveUser()?.pubkey ?? ''))}
          />
        {/key}
      </div>
    </div>

    <!-- Reference insertion -->
    <div class="form-control mt-3">
      <span class="label-text mb-1 block">{m.note_create_modal_reference_label()}</span>
      <div class="flex gap-2">
        <input
          class="input-bordered input input-sm flex-1"
          placeholder={m.note_create_modal_reference_placeholder()}
          data-testid="note-reference-input"
          bind:value={referenceInput}
          onkeydown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              insertReference();
            }
          }}
        />
        <button
          type="button"
          class="btn btn-sm"
          data-testid="note-reference-insert"
          disabled={!referenceInput.trim()}
          onclick={insertReference}
        >
          {m.note_create_modal_reference_insert()}
        </button>
      </div>
      {#if referenceError}
        <span class="mt-1 text-xs text-error" data-testid="note-reference-error">
          {referenceError}
        </span>
      {/if}
    </div>

    <!-- Community targeting -->
    {#if communityPubkeys.length > 0}
      <label class="form-control mt-3">
        <span class="label-text mb-1 block">{m.note_create_modal_community_label()}</span>
        <select
          class="select-bordered select select-sm"
          bind:value={community}
          aria-label={m.note_create_modal_community_label()}
        >
          <option value="">{m.note_create_modal_community_none()}</option>
          {#each communityPubkeys as pubkey (pubkey)}
            {@const profile = profileMap.get(pubkey)}
            <option value={pubkey}>{getDisplayName(profile) || pubkey.slice(0, 8)}</option>
          {/each}
        </select>
      </label>
    {/if}

    <div class="mt-3">
      <ProtectedToggle bind:checked={isProtected} disabled={isSubmitting} />
    </div>

    {#if submitError}
      <div class="mt-3 alert alert-error" role="alert">
        <span class="text-sm">{submitError}</span>
      </div>
    {/if}

    <div class="modal-action">
      <button
        type="button"
        class="btn btn-ghost"
        disabled={isSubmitting}
        onclick={() => modalStore.closeModal()}
      >
        {m.common_cancel()}
      </button>
      <button
        type="button"
        class="btn btn-primary"
        data-testid="note-publish-button"
        disabled={!canSubmit || isSubmitting}
        onclick={handleSubmit}
      >
        {#if isSubmitting}
          <span class="loading loading-sm loading-spinner"></span>
        {/if}
        {m.note_create_modal_publish()}
      </button>
    </div>
  </div>
  <button
    type="button"
    class="modal-backdrop"
    aria-label="Close"
    onclick={() => modalStore.closeModal()}
  ></button>
</dialog>
