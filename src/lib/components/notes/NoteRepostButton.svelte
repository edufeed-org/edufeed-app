<script>
  import { TimelineModel } from 'applesauce-core/models';
  import { sharesFilters, sharesLoader } from '$lib/loaders/shares.js';
  import { RepostIcon } from '$lib/components/icons';
  import { modalStore } from '$lib/stores/modal.svelte.js';
  import { createRepost } from '$lib/helpers/communityRepost.js';
  import { showToast } from '$lib/helpers/toast.js';
  import { eventStore } from '$lib/stores/nostr-infrastructure.svelte';
  import * as m from '$lib/paraglide/messages';

  /** @type {{ note: any, activeUser?: any, extraRelays?: string[] }} */
  let { note, activeUser = null, extraRelays = undefined } = $props();

  // reposts and quotes of this note, deleted ones dropped by the model
  let shares = $state.raw(/** @type {any[]} */ ([]));
  const sharedByMe = $derived(
    !!activeUser && shares.some((/** @type {any} */ s) => s.pubkey === activeUser.pubkey)
  );
  function closeMenu() {
    /** @type {HTMLElement | null} */ (document.activeElement)?.blur();
  }

  async function repost() {
    closeMenu();
    try {
      const done = await createRepost(note, activeUser.signer);
      if (done) showToast(m.note_repost_done(), 'success');
      else showToast(m.community_share_deleted_event(), 'error');
    } catch {
      showToast(m.note_repost_failed(), 'error');
    }
  }

  function quote() {
    closeMenu();
    modalStore.openModal('createNote', { quote: note });
  }

  $effect(() => {
    if (!note?.id) return;

    const modelSub = eventStore
      .model(TimelineModel, sharesFilters(note.id))
      .subscribe((events) => (shares = events || []));
    /** @type {import('rxjs').Subscription | undefined} */
    let loaderSub;
    // deferred like the reactions, so a feed does not open with a burst
    const timer = setTimeout(() => (loaderSub = sharesLoader(note, extraRelays).subscribe()), 200);

    return () => {
      clearTimeout(timer);
      loaderSub?.unsubscribe();
      modelSub.unsubscribe();
    };
  });
</script>

{#if activeUser}
  <div class="dropdown" data-testid="note-repost-menu">
    <button
      tabindex="0"
      class="btn gap-1 btn-ghost btn-sm {sharedByMe ? 'text-primary' : ''}"
      aria-label={m.note_repost_menu()}
      title={sharedByMe ? m.note_repost_mine() : m.note_repost_menu()}
      data-testid="note-repost-button"
    >
      <RepostIcon class_="w-4 h-4" />
      {#if shares.length > 0}
        <span class="text-xs">{shares.length}</span>
      {/if}
    </button>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <ul tabindex="0" class="dropdown-content menu z-10 w-44 rounded-box bg-base-100 p-2 shadow-lg">
      <li><button data-testid="note-repost" onclick={repost}>{m.note_repost()}</button></li>
      <li><button data-testid="note-quote" onclick={quote}>{m.note_quote()}</button></li>
    </ul>
  </div>
{/if}
