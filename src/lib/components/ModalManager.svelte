<script>
  import { goto } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { modalStore } from '$lib/stores/modal.svelte.js';
  import { resourceCreatePath } from '$lib/helpers/contentCreation.js';
  import { lazyComponent } from '$lib/helpers/lazy-component.svelte.js';

  /**
   * ModalManager - Centralized modal rendering component
   *
   * Single source of truth for global modal rendering: reads the modal store
   * and mounts whichever modal is active.
   *
   * Every modal is loaded lazily via `import()` at open time. ModalManager
   * sits in the root layout, so a static import here would put the modal's
   * whole dependency graph (login flows, calendar forms, polls, meet,
   * membership, …) into every page's preload list — that was most of the
   * ~290 chunks the landing page shipped before hydration.
   */

  /** @typedef {import('$lib/stores/modal.svelte.js').ModalType} ModalType */

  const modal = modalStore;

  // Unique <dialog> ids for modals that open via showModal(); CSS-only modals
  // (no entry here) need no id/effect plumbing.
  /** @type {Partial<Record<ModalType, string>>} */
  const DIALOG_IDS = {
    login: 'global-login-modal',
    privateKey: 'global-private-key-modal',
    bunker: 'global-bunker-modal',
    npubLogin: 'global-npub-login-modal',
    googleLogin: 'global-google-login-modal',
    signup: 'global-signup-modal',
    createCommunity: 'create-community-modal',
    profile: 'edit-profile-modal',
    addBookmark: 'add-bookmark-modal',
    shareByNaddr: 'share-by-naddr-modal',
    reportMetadata: 'report-metadata-modal',
    'recovery-download': 'recovery-download-modal',
    deleteCommunity: 'delete-community-modal',
    reportIssue: 'report-issue-modal'
  };

  // Lazy loaders, keyed by modal type. Reading `.Component` triggers the import.
  /** @type {Partial<Record<ModalType, { readonly Component: any }>>} */
  const MODALS = {
    login: lazyComponent(() => import('./LoginModal.svelte')),
    privateKey: lazyComponent(() => import('./LoginWithPrivateKey.svelte')),
    bunker: lazyComponent(() => import('./LoginWithBunker.svelte')),
    npubLogin: lazyComponent(() => import('./LoginWithNpub.svelte')),
    googleLogin: lazyComponent(() => import('./LoginWithGoogle.svelte')),
    signup: lazyComponent(() => import('./SignupModal.svelte')),
    eventDetails: lazyComponent(() => import('./calendar/CalendarEventDetailsModal.svelte')),
    createCommunity: lazyComponent(() => import('./CreateCommunityModal.svelte')),
    webcalQRCode: lazyComponent(() => import('./calendar/WebcalQRCodeModal.svelte')),
    profile: lazyComponent(() => import('./EditProfileModal.svelte')),
    createCalendar: lazyComponent(() => import('./calendar/CalendarCreationModal.svelte')),
    calendarEvent: lazyComponent(() => import('./calendar/CalendarEventModal.svelte')),
    addBookmark: lazyComponent(() => import('./bookmarks/AddBookmarkModal.svelte')),
    shareByNaddr: lazyComponent(() => import('./shared/ShareByNaddrModal.svelte')),
    inviteToEvent: lazyComponent(() => import('./calendar/InviteToEventModal.svelte')),
    reportMetadata: lazyComponent(() => import('./shared/ReportMetadataModal.svelte')),
    createPoll: lazyComponent(() => import('./polls/PollCreateModal.svelte')),
    createNote: lazyComponent(() => import('./notes/NoteCreateModal.svelte')),
    'recovery-download': lazyComponent(() => import('./RecoveryDownloadModal.svelte')),
    deleteCommunity: lazyComponent(() => import('./community/DeleteCommunityModal.svelte')),
    membershipApply: lazyComponent(() => import('./membership/MembershipApplyModal.svelte')),
    nip05Activated: lazyComponent(() => import('./membership/Nip05ActivatedModal.svelte')),
    suggestedCommunities: lazyComponent(() => import('./SuggestedCommunitiesModal.svelte')),
    resourceVariantPicker: lazyComponent(
      () => import('./educational/ResourceVariantPickerModal.svelte')
    ),
    concordInvites: lazyComponent(() => import('./community/channels/InviteInboxModal.svelte')),
    callSwitchConfirm: lazyComponent(() => import('./groups/CallSwitchConfirmModal.svelte')),
    callLeaveConfirm: lazyComponent(() => import('./groups/CallLeaveConfirmModal.svelte')),
    logoutConfirm: lazyComponent(() => import('./shared/LogoutConfirmModal.svelte')),
    callPreJoin: lazyComponent(() => import('./groups/CallPreJoinModal.svelte')),
    breakoutAssignment: lazyComponent(() => import('./groups/BreakoutAssignmentModal.svelte')),
    connectionStatus: lazyComponent(() => import('./shared/ConnectionStatusModal.svelte')),
    reportIssue: lazyComponent(() => import('./shared/ReportIssueModal.svelte')),
    profileQr: lazyComponent(() => import('./profile/ProfileQrModal.svelte')),
    addToList: lazyComponent(() => import('./lists/AddToListModal.svelte')),
    whatsNew: lazyComponent(() => import('./shared/WhatsNewModal.svelte'))
  };

  /** @type {any} */
  const props = $derived(modal.modalProps);
  const communityPubkey = $derived(/** @type {string} */ (props?.communityPubkey) || '');

  /**
   * Handle a finished login flow (private key / bunker / npub).
   *
   * These fire once the sub-modal has closed its own <dialog>, so the login
   * flow is over and the whole stack must go away. Transitioning back to
   * 'login' here (the previous behaviour) re-opened the login modal on top of
   * the freshly authenticated app — the user appeared to be logged in but was
   * still staring at the login dialog.
   */
  function handleAccountCreated() {
    modal.closeModal();
  }

  /** @param {string} variantId */
  function handleResourceVariantSelect(variantId) {
    const target = communityPubkey;
    modal.closeModal();
    goto(/** @type {any} */ (resolve)(resourceCreatePath(variantId, target)));
  }

  /**
   * Per-modal props. Modals not listed here take no props.
   * @param {ModalType} type
   * @returns {Record<string, any>}
   */
  function propsFor(type) {
    const modalId = DIALOG_IDS[type];
    switch (type) {
      case 'login':
        return {
          modalId,
          // Seamless hand-off between login methods.
          onNSECTransition: () => modal.transitionModal('login', 'privateKey'),
          onBunkerTransition: () => modal.transitionModal('login', 'bunker'),
          onNpubTransition: () => modal.transitionModal('login', 'npubLogin'),
          onGoogleTransition: () => modal.transitionModal('login', 'googleLogin')
        };
      case 'privateKey':
      case 'npubLogin':
        return { modalId, onAccountCreated: handleAccountCreated };
      case 'bunker':
        return {
          modalId,
          onAccountCreated: handleAccountCreated,
          onBack: () => modal.transitionModal('bunker', 'login')
        };
      case 'signup':
        return {
          modalId,
          externalSignup: !!props?.externalSignup,
          initialName: props?.initialName ?? ''
        };
      case 'createPoll':
        return { communityPubkey };
      case 'createNote':
        return { communityPubkey, quote: props?.quote };
      case 'resourceVariantPicker':
        return {
          open: true,
          onSelect: handleResourceVariantSelect,
          onClose: () => modal.closeModal()
        };
      case 'concordInvites':
        return { onClose: () => modal.closeModal() };
      case 'callSwitchConfirm': {
        const callbacks = /** @type {any} */ (modal.modalCallbacks);
        return {
          title: props?.title ?? '',
          onConfirm: () => callbacks?.onConfirm?.(),
          onCancel: () => callbacks?.onCancel?.()
        };
      }
      case 'callLeaveConfirm': {
        const callbacks = /** @type {any} */ (modal.modalCallbacks);
        return {
          guest: props?.guest === true,
          onConfirm: () => callbacks?.onConfirm?.(),
          onCancel: () => callbacks?.onCancel?.()
        };
      }
      case 'logoutConfirm': {
        const callbacks = /** @type {any} */ (modal.modalCallbacks);
        return {
          mode: props?.mode ?? 'current',
          count: props?.count ?? 1,
          canDownload: props?.canDownload === true,
          onConfirm: () => callbacks?.onConfirm?.(),
          onCancel: () => callbacks?.onCancel?.(),
          onBackup: () => callbacks?.onBackup?.()
        };
      }
      case 'callPreJoin': {
        const callbacks = /** @type {any} */ (modal.modalCallbacks);
        return {
          title: props?.title ?? '',
          // The lobby's answer carries the chosen media (camera / mic on).
          onConfirm: (/** @type {unknown} */ media) => callbacks?.onConfirm?.(media),
          onCancel: () => callbacks?.onCancel?.()
        };
      }
      case 'breakoutAssignment': {
        const callbacks = /** @type {any} */ (modal.modalCallbacks);
        return {
          roomName: props?.roomName ?? '',
          autoMs: typeof props?.autoMs === 'number' ? props.autoMs : 5000,
          onConfirm: () => callbacks?.onConfirm?.(),
          onCancel: () => callbacks?.onCancel?.()
        };
      }
      case 'connectionStatus':
        return { onClose: () => modal.closeModal() };
      case 'nip05Activated':
        return { address: /** @type {string} */ (props?.address) || '' };
      case 'profileQr':
        return {
          pubkey: /** @type {string} */ (props?.pubkey) || '',
          npub: /** @type {string} */ (props?.npub) || '',
          onClose: () => modal.closeModal()
        };
      case 'addToList':
        return {
          pubkey: /** @type {string} */ (props?.pubkey) || '',
          onClose: () => modal.closeModal()
        };
      case 'whatsNew': {
        const callbacks = /** @type {any} */ (modal.modalCallbacks);
        return {
          steps: props?.steps ?? [],
          Scene: props?.Scene,
          doneLabel: props?.doneLabel ?? '',
          onDone: () => callbacks?.onDone?.(),
          onClose: () => modal.closeModal()
        };
      }
      default:
        return modalId ? { modalId } : {};
    }
  }

  const activeType = $derived(modal.activeModal);
  // Reading `.Component` here is what kicks off the chunk load.
  const ActiveModal = $derived(MODALS[activeType]?.Component ?? null);

  // Open the <dialog> once the lazily loaded modal is in the DOM. `$effect`
  // runs after the template has rendered `ActiveModal`, so the element exists.
  // Closing needs no counterpart: the store flipping to 'none' unmounts the
  // modal, which removes its <dialog> from the top layer.
  $effect(() => {
    const id = DIALOG_IDS[activeType];
    if (!id || !ActiveModal) return;
    const dialog = /** @type {HTMLDialogElement | null} */ (document.getElementById(id));
    if (dialog && !dialog.open) dialog.showModal();
  });
</script>

{#if ActiveModal}
  {#key activeType}
    <ActiveModal {...propsFor(activeType)} />
  {/key}
{/if}
