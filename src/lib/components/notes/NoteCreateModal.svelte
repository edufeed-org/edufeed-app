<!--
  NoteCreateModal — compose and publish a kind 1 short text note (issue #36).
  Write/Preview tabs; opened from a community, the note carries its h-tag.
-->

<script>
  import { tick } from 'svelte';
  import { NoteFactory } from 'applesauce-common/factories';
  import { getDisplayName, getSeenRelays } from 'applesauce-core/helpers';
  import { nip19 } from 'nostr-tools';
  import { modalStore } from '$lib/stores/modal.svelte.js';
  import { finalizeDraft } from '$lib/helpers/event-factory.js';
  import { publishEvent } from '$lib/services/publish-service.js';
  import { useActiveUser } from '$lib/stores/accounts.svelte.js';
  import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
  import { useProfileMap } from '$lib/stores/profile-map.svelte.js';
  import { pTagPubkeys } from '$lib/helpers/mention-autocomplete.js';
  import NostrContentRenderer from '$lib/components/shared/NostrContentRenderer.svelte';
  import ComposerInput from '$lib/components/shared/ComposerInput.svelte';
  import LicensedImageInput from '$lib/components/shared/LicensedImageInput.svelte';
  import ImageWithFallback from '$lib/components/shared/ImageWithFallback.svelte';
  import LicenseBadge from '$lib/components/shared/LicenseBadge.svelte';
  import EmojiPicker from '$lib/components/shared/EmojiPicker.svelte';
  import { CloseIcon, SmilePlusIcon } from '$lib/components/icons';
  import { customEmojisIn } from '$lib/helpers/emoji-autocomplete.js';
  import { useUserEmojiSets } from '$lib/stores/user-emoji-sets.svelte.js';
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
   * @property {any} [quote] - a note to quote: its address is prefilled below the cursor
   */
  /** @type {Props} */
  let { communityPubkey = '', quote = undefined } = $props();

  const getActiveUser = useActiveUser();

  // svelte-ignore state_referenced_locally
  let content = $state(quote ? `\n\nnostr:${quoteAddress(quote)}` : '');
  /** @type {'write' | 'preview'} */
  let activeTab = $state('write');
  let isSubmitting = $state(false);
  let submitError = $state('');
  // NIP-70: off by default — a protected note reaches only relays that
  // authenticate the author, i.e. fewer readers.
  let isProtected = $state(false);

  // Images picked in this dialog, each with its kind 1063 license
  // attestation. The URL lives in the text; an image counts only while its
  // URL is still there.
  /** @type {import('$lib/helpers/noteImages.js').NoteImage[]} */
  let images = $state.raw([]);
  const shownImages = $derived(imagesInText(content, images));
  /** @type {import('$lib/components/shared/ComposerInput.svelte').default | undefined} */
  let composer = $state();

  const getUserEmojiSets = useUserEmojiSets();
  const customEmojiSets = $derived(getUserEmojiSets());
  let pickerOpen = $state(false);
  /** @type {HTMLButtonElement | undefined} */
  let emojiButton = $state();
  // When the picker last closed by a click outside: that same click may be on
  // the emoji button, which must then not reopen it.
  let pickerClosedAt = 0;

  /**
   * Float the picker in the top layer, next to the emoji button: the modal
   * box scrolls and would clip it, and in the flow it resizes the dialog.
   * Without the Popover API the picker simply stays in the flow.
   * @param {HTMLElement} node
   */
  function floatPicker(node) {
    if (typeof node.showPopover !== 'function' || !emojiButton) return;
    const anchor = emojiButton.getBoundingClientRect();
    node.showPopover();
    const { width, height } = node.getBoundingClientRect();
    // below the button when it fits, else on the side with more room, shrunk
    // to that room so it never covers the button
    const roomBelow = window.innerHeight - anchor.bottom - 12;
    const roomAbove = anchor.top - 12;
    const above = height > roomBelow && roomAbove > roomBelow;
    const fitted = Math.min(height, above ? roomAbove : roomBelow);
    node.style.height = `${fitted}px`;
    node.style.top = `${above ? anchor.top - 4 - fitted : anchor.bottom + 4}px`;
    node.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8))}px`;
  }

  /** @param {string | { shortcode: string, url: string }} emoji */
  function pickEmoji(emoji) {
    composer?.insert(emoji);
    pickerOpen = false;
  }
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

  /** @param {any} event */
  function quoteAddress(event) {
    const relays = Array.from(getSeenRelays(event) ?? []).slice(0, 3);
    return nip19.neventEncode({ id: event.id, relays, author: event.pubkey, kind: event.kind });
  }

  const canSubmit = $derived(content.trim().length > 0 && !isSubmitting);

  // Fresh object per derive so applesauce's Symbol-keyed parse cache stays
  // correct. Only built while the preview tab is active.
  const previewEvent = $derived.by(() => {
    if (activeTab !== 'preview') return null;
    return {
      kind: 1,
      content,
      tags: [
        ...noteImetaTags(content, images),
        ...customEmojisIn(content, customEmojiSets).map((e) => ['emoji', e.shortcode, e.url])
      ],
      pubkey: getActiveUser()?.pubkey ?? '',
      created_at: Math.floor(Date.now() / 1000),
      id: '',
      sig: ''
    };
  });

  // the author, for the license dialog's "I created this" credit
  const getProfileMap = useProfileMap(() => {
    const own = getActiveUser()?.pubkey;
    return own ? [own] : [];
  });
  let profileMap = $derived(getProfileMap());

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
      if (communityPubkey) {
        communityEvent = eventStore.getReplaceable(10222, communityPubkey) || null;
      }

      const draft = await finalizeDraft(
        // NIP-30: custom emojis the text still references become emoji tags
        NoteFactory.create(content.trim(), { emojis: customEmojisIn(content, customEmojiSets) })
      );
      draft.tags.push(...noteImetaTags(content, images));

      // NoteFactory doesn't add h-tags; append for community targeting.
      if (communityPubkey) draft.tags.push(['h', communityPubkey]);
      // NoteFactory writes the q tag from the address; the p tag notifies the quoted author.
      if (quote && content.includes(quoteAddress(quote))) draft.tags.push(['p', quote.pubkey]);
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
        {customEmojiSets}
      />
      <button
        type="button"
        class="btn mt-1 btn-circle btn-ghost btn-sm"
        data-testid="note-emoji-button"
        title={m.chat_emoji_button()}
        aria-label={m.chat_emoji_button()}
        aria-expanded={pickerOpen}
        bind:this={emojiButton}
        onclick={() => {
          if (Date.now() - pickerClosedAt > 300) pickerOpen = !pickerOpen;
        }}><SmilePlusIcon class="h-5 w-5" /></button
      >
      {#if pickerOpen}
        <div
          popover="auto"
          class="note-emoji-picker mt-1 flex h-80 w-72 max-w-full flex-col rounded-lg border border-base-300 bg-base-100 shadow-xl"
          use:floatPicker
          onbeforetoggle={(/** @type {ToggleEvent} */ e) => {
            if (e.newState === 'closed') {
              pickerOpen = false;
              pickerClosedAt = Date.now();
            }
          }}
        >
          <EmojiPicker onSelect={pickEmoji} {customEmojiSets} onSelectCustom={pickEmoji} />
        </div>
      {/if}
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

<style>
  /* the browser centres a popover; floatPicker sets top/left instead */
  .note-emoji-picker:popover-open {
    position: fixed;
    inset: auto;
    margin: 0;
  }
</style>
