<!--
  ChatComposer — the reply-preview strip plus the rounded send form, extracted
  from GroupChat so the main timeline and the thread panel share one
  implementation. Two composers are live at once (one per surface), so `value`
  and `replyTo` are bindable rather than owned here; publishing stays with the
  caller.

  The field is ComposerInput's multiline mode, like the DM composer: Enter
  sends, Shift+Enter breaks the line, and the field grows with the text up to
  ComposerInput's cap and scrolls beyond it. It must NOT get DaisyUI's `input`
  class — that pins the height to one row (issue dfc435d5: the text vanished
  and the lines sat a whole field height apart).
-->
<script>
  import * as m from '$lib/paraglide/messages';
  import { PollIcon, SmilePlusIcon } from '$lib/components/icons';
  import EmojiPicker from '$lib/components/shared/EmojiPicker.svelte';
  import ComposerInput from '$lib/components/shared/ComposerInput.svelte';
  import { fileDropZone } from '$lib/helpers/file-drop.js';

  /**
   * @typedef {Object} Props
   * @property {string} value - bindable draft text
   * @property {string} placeholder
   * @property {boolean} [disabled] - no active user / cannot post here
   * @property {boolean} [sending]
   * @property {() => void} onSubmit
   * @property {{content: string, name?: string} | null} [replyTo] - shows the quote strip when set (`name`: who is being answered)
   * @property {(() => void) | null} [onCancelReply]
   * @property {string} [testid] - data-testid for the input
   * @property {(() => void) | null} [onOpenApps] - opt-in: renders the "+" apps
   *   button before the input. Only the timeline composer passes this; the
   *   ThreadPanel composer leaves it null (webxdc sessions are channel-scoped,
   *   not thread-scoped).
   * @property {((files: File[]) => void) | null} [onAttachFiles] - opt-in: renders
   *   the attach-file button and makes the pill accept pasted and dropped
   *   files, all landing here. The caller owns the upload; `uploading`
   *   mirrors its in-flight state back onto the button.
   * @property {boolean} [uploading]
   * @property {boolean} [pasteOnly] - with onAttachFiles: no attach button and no
   *   drop zone, a pasted file still reaches the callback (a legacy NIP-04
   *   thread answers it with "not possible here")
   * @property {boolean} [paper] - the composer sits on the beige page, not on a
   *   paper pane: paper pill with a shadow, or it vanishes into the page
   * @property {import('svelte').Snippet} [actions] - extra buttons before the
   *   field (the DM thread's call button)
   * @property {import('$lib/helpers/emoji-autocomplete.js').EmojiPack[]} [customEmojiSets]
   *   the user's NIP-30 packs, for the ':' autocomplete and inline rendering
   * @property {(() => void) | null} [onOpenPoll] - opt-in: renders the poll
   *   button before the input. Same timeline-only rule as onOpenApps (a poll
   *   is a room timeline row, not a thread reply).
   */

  /** @type {Props} */
  let {
    value = $bindable(''),
    placeholder,
    disabled = false,
    sending = false,
    onSubmit,
    replyTo = null,
    onCancelReply = null,
    testid = undefined,
    onOpenApps = null,
    onAttachFiles = null,
    uploading = false,
    onOpenPoll = null,
    customEmojiSets = [],
    pasteOnly = false,
    paper = false,
    actions = undefined
  } = $props();

  /** @type {ReturnType<typeof ComposerInput> | undefined} */
  let field = $state(undefined);
  let pickerOpen = $state(false);

  /** Focus the field (a caller's reply button). */
  export function focus() {
    field?.focus();
  }

  /** @param {string | { shortcode: string, url: string }} emoji */
  function pick(emoji) {
    field?.insert(emoji);
    pickerOpen = false;
  }

  let fileInput = $state(/** @type {HTMLInputElement | null} */ (null));

  /** @param {Event} e */
  function handleFileChange(e) {
    const input = /** @type {HTMLInputElement} */ (e.currentTarget);
    const files = Array.from(input.files ?? []);
    // Reset so picking the same file again re-fires change.
    input.value = '';
    if (files.length) onAttachFiles?.(files);
  }

  /** @param {File[]} files */
  function takeFiles(files) {
    if (!disabled && !uploading) onAttachFiles?.(files);
  }
</script>

{#if replyTo}
  <div
    class="flex items-center gap-2 border-t border-base-300 bg-base-200 px-4 py-1 text-xs"
    data-testid="chat-reply-strip"
  >
    <span class="truncate opacity-70"
      >↩ {#if replyTo.name}<span class="mr-1 font-medium">{replyTo.name}</span
        >{/if}{replyTo.content.slice(0, 80)}</span
    >
    {#if onCancelReply}
      <button type="button" class="btn ml-auto btn-ghost btn-xs" onclick={onCancelReply}>
        ✕
      </button>
    {/if}
  </div>
{/if}

<div class="relative shrink-0">
  {#if pickerOpen}
    <div
      class="absolute bottom-full left-4 z-10 mb-1 flex max-h-80 w-72 flex-col rounded-lg bg-base-100 shadow-xl"
    >
      <EmojiPicker onSelect={pick} {customEmojiSets} onSelectCustom={pick} />
    </div>
  {/if}
  <form
    class="m-4 mt-2 flex shrink-0 items-end gap-2 rounded-3xl border border-base-300 {paper
      ? 'bg-base-100 shadow-md'
      : 'bg-base-200'} p-1.5 data-[dragging=true]:border-primary data-[dragging=true]:bg-primary/10 data-[dragging=true]:ring-2 data-[dragging=true]:ring-primary"
    data-testid="chat-composer-form"
    use:fileDropZone={{
      onFiles: takeFiles,
      enabled: Boolean(onAttachFiles) && !pasteOnly && !disabled && !uploading
    }}
    onsubmit={(/** @type {SubmitEvent} */ e) => {
      e.preventDefault();
      onSubmit();
    }}
  >
    <button
      type="button"
      class="btn btn-circle btn-ghost btn-sm"
      data-testid="chat-emoji-button"
      title={m.chat_emoji_button()}
      aria-label={m.chat_emoji_button()}
      onclick={() => (pickerOpen = !pickerOpen)}
      {disabled}><SmilePlusIcon class="h-5 w-5" /></button
    >
    {#if onOpenApps}
      <button
        type="button"
        class="btn btn-circle btn-ghost btn-sm"
        data-testid="chat-apps-button"
        title={m.webxdc_apps_button()}
        aria-label={m.webxdc_apps_button()}
        onclick={onOpenApps}
        {disabled}>+</button
      >
    {/if}
    {#if onAttachFiles && !pasteOnly}
      <input
        bind:this={fileInput}
        type="file"
        multiple
        class="hidden"
        data-testid="chat-attach-input"
        onchange={handleFileChange}
      />
      <button
        type="button"
        class="btn btn-circle btn-ghost btn-sm"
        data-testid="chat-attach-button"
        title={m.chat_attach_file()}
        aria-label={m.chat_attach_file()}
        onclick={() => fileInput?.click()}
        disabled={disabled || uploading}
      >
        {#if uploading}
          <span class="loading loading-xs loading-spinner"></span>
        {:else}
          📎
        {/if}
      </button>
    {/if}
    {#if onOpenPoll}
      <button
        type="button"
        class="btn btn-circle btn-ghost btn-sm"
        data-testid="chat-poll-button"
        title={m.groups_poll_button()}
        aria-label={m.groups_poll_button()}
        onclick={onOpenPoll}
        {disabled}><PollIcon class_="h-4 w-4" /></button
      >
    {/if}
    {#if actions}{@render actions()}{/if}
    <ComposerInput
      bind:this={field}
      bind:value
      {customEmojiSets}
      {placeholder}
      {disabled}
      multiline
      onfocus={() => (pickerOpen = false)}
      onFiles={onAttachFiles ? takeFiles : undefined}
      onSubmit={() => !disabled && !sending && value.trim() && onSubmit()}
      class="block min-h-[2rem] w-full px-2 py-1.5 leading-snug"
      {testid}
    />
    <button
      class="btn btn-circle btn-sm btn-neutral"
      type="submit"
      disabled={sending || !value.trim()}>➤</button
    >
  </form>
</div>

{#if pickerOpen}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 z-[9]"
    onclick={() => (pickerOpen = false)}
    onkeydown={(e) => {
      if (e.key === 'Escape') pickerOpen = false;
    }}
  ></div>
{/if}
