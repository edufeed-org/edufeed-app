/** @vitest-environment jsdom */
/**
 * NoteCreateModal Component Tests (issue #36)
 *
 * Kind 1 note composer: textarea + preview tab, publish via factory
 * (NoteBlueprint) + publishEvent outbox, community h-tag from the opener.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@testing-library/svelte';
import { nip19 } from 'nostr-tools';

// jsdom does not implement window.matchMedia; app-settings.svelte.js calls it
// at import-time. Stub it before any module load triggers that path.
vi.hoisted(() => {
  if (typeof window !== 'undefined' && !window.matchMedia) {
    // @ts-ignore
    window.matchMedia = () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {}
    });
  }
});

import NoteCreateModal from '$lib/components/notes/NoteCreateModal.svelte';

const PUBKEY = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';
const COMMUNITY = 'c0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ffeec0ff';

/** @type {{ publishSpy: any, signEventSpy: any, closeSpy: any, addSpy: any, announceSpy: any, activeUser: any }} */
const spies = vi.hoisted(() => ({
  publishSpy: null,
  signEventSpy: null,
  closeSpy: null,
  addSpy: null,
  announceSpy: null,
  activeUser: null
}));

vi.mock('$lib/stores/modal.svelte.js', () => ({
  modalStore: { closeModal: (/** @type {any[]} */ ...args) => spies.closeSpy(...args) }
}));

vi.mock('$lib/services/publish-service.js', () => ({
  publishEvent: (/** @type {any[]} */ ...args) => spies.publishSpy(...args)
}));

vi.mock('$lib/helpers/protected-publish-feedback.js', () => ({
  announceProtectedPublish: (/** @type {any[]} */ ...args) => spies.announceSpy(...args)
}));

vi.mock('$lib/stores/accounts.svelte.js', () => ({
  useActiveUser: () => () => spies.activeUser
}));

vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  eventStore: {
    add: (/** @type {any[]} */ ...args) => spies.addSpy(...args),
    getReplaceable: vi.fn().mockReturnValue(null)
  },
  // reached through ComposerInput → MentionAutocomplete → ProfileAvatar
  pool: { request: vi.fn() }
}));

vi.mock('$lib/stores/profile-map.svelte.js', () => ({
  useProfileMap: () => () => new Map()
}));

vi.mock('$lib/stores/user-emoji-sets.svelte.js', () => ({
  useUserEmojiSets: () => () => [
    { packName: 'Pack', emojis: [{ shortcode: 'party', url: 'https://e.example/party.png' }] }
  ]
}));

vi.mock(
  '$lib/components/shared/EmojiPicker.svelte',
  () => import('../chat/__tests__/fixtures/EmojiPickerStub.svelte')
);

vi.mock(
  '$lib/stores/mention-candidates.svelte.js',
  () => import('./fixtures/mention-candidates-mock.svelte.js')
);

/**
 * Type into the contenteditable composer the way a keyboard would.
 * @param {HTMLElement} editor
 * @param {string} text
 */
async function typeInto(editor, text) {
  editor.textContent = text;
  await fireEvent.input(editor);
}

function StubComponent() {}
vi.mock('$lib/components/shared/NostrContentRenderer.svelte', () => ({
  default: StubComponent
}));

vi.mock(
  '$lib/components/shared/LicensedImageInput.svelte',
  () => import('./fixtures/LicensedImageInputPickStub.svelte')
);

describe('NoteCreateModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    spies.publishSpy = vi
      .fn()
      .mockResolvedValue({ success: true, relays: ['wss://relay.example'], successCount: 1 });
    spies.signEventSpy = vi.fn(async (/** @type {any} */ template) => ({
      ...template,
      id: 'signed-id',
      sig: 'signed-sig',
      pubkey: PUBKEY
    }));
    spies.closeSpy = vi.fn();
    spies.addSpy = vi.fn();
    spies.announceSpy = vi.fn();
    spies.activeUser = {
      pubkey: PUBKEY,
      signer: {
        getPublicKey: async () => PUBKEY,
        signEvent: (/** @type {any} */ t) => spies.signEventSpy(t)
      }
    };
  });

  it('disables publish until content is non-empty', async () => {
    render(NoteCreateModal, { props: {} });
    const submit = /** @type {HTMLButtonElement} */ (screen.getByTestId('note-publish-button'));
    expect(submit.disabled).toBe(true);

    const textarea = screen.getByTestId('note-content-input');
    await typeInto(textarea, 'Hello feed');
    expect(submit.disabled).toBe(false);

    await typeInto(textarea, '   ');
    expect(submit.disabled).toBe(true);
  });

  it('publishes an attached image as a content URL with an imeta tag, text optional', async () => {
    render(NoteCreateModal);
    const picker = screen.getByTestId('stub-pick-image');
    // the composer wants the button only, not the URL field
    expect(picker.dataset.urlInput).toBe('false');
    await fireEvent.click(picker);

    const url = `https://blossom.example/${'a'.repeat(64)}.png`;
    await waitFor(() => expect(screen.getByTestId('note-image-thumb')).toBeTruthy());
    const editor = screen.getByTestId('note-content-input');
    await waitFor(() => expect(editor.textContent).toContain(url));
    const publish = /** @type {HTMLButtonElement} */ (screen.getByTestId('note-publish-button'));
    expect(publish.disabled).toBe(false);
    await fireEvent.click(publish);

    await waitFor(() => expect(spies.publishSpy).toHaveBeenCalled());
    const signed = spies.publishSpy.mock.calls[0][0];
    expect(signed.content).toBe(url);
    // the URL sits in the text, where the author can write around it
    expect(spies.signEventSpy.mock.calls[0][0].content).toBe(url);
    expect(signed.tags).toContainEqual([
      'imeta',
      `url ${url}`,
      'm image/png',
      `x ${'a'.repeat(64)}`
    ]);
  });

  it('drops a removed image from the note', async () => {
    render(NoteCreateModal);
    await fireEvent.click(screen.getByTestId('stub-pick-image'));
    await fireEvent.click(await screen.findByTestId('note-image-remove'));
    expect(screen.queryByTestId('note-image-thumb')).toBeNull();
    expect(
      /** @type {HTMLButtonElement} */ (screen.getByTestId('note-publish-button')).disabled
    ).toBe(true);
  });

  it('quotes a note: its address is prefilled, the q tag and the author p tag are published', async () => {
    const quote = { id: 'c'.repeat(64), pubkey: 'd'.repeat(64), kind: 1, tags: [], content: 'x' };
    render(NoteCreateModal, { props: { quote } });
    const editor = screen.getByTestId('note-content-input');
    await waitFor(() => expect(editor.textContent).toContain('nostr:nevent1'));
    await fireEvent.click(screen.getByTestId('note-publish-button'));

    await waitFor(() => expect(spies.publishSpy).toHaveBeenCalled());
    const [signed, tagged] = spies.publishSpy.mock.calls[0];
    expect(signed.tags.some((/** @type {string[]} */ t) => t[0] === 'q' && t[1] === quote.id)).toBe(
      true
    );
    expect(signed.tags).toContainEqual(['p', quote.pubkey]);
    expect(tagged).toContain(quote.pubkey);
  });

  it('has no embed field and no community picker', () => {
    render(NoteCreateModal, { props: { communityPubkey: COMMUNITY } });
    expect(screen.queryByTestId('note-reference-input')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('switches to the preview tab', async () => {
    render(NoteCreateModal, { props: {} });

    const textarea = screen.getByTestId('note-content-input');
    await typeInto(textarea, 'Preview me');

    await fireEvent.click(screen.getByTestId('note-tab-preview'));
    expect(screen.getByTestId('note-preview-pane')).toBeTruthy();
    expect(screen.queryByTestId('note-content-input')).toBeFalsy();

    await fireEvent.click(screen.getByTestId('note-tab-write'));
    expect(screen.getByTestId('note-content-input')).toBeTruthy();
  });

  it('publishes a kind 1 note and closes the modal', async () => {
    render(NoteCreateModal, { props: {} });

    await typeInto(screen.getByTestId('note-content-input'), 'Hello feed');
    await fireEvent.click(screen.getByTestId('note-publish-button'));

    await waitFor(() => {
      expect(spies.publishSpy).toHaveBeenCalledTimes(1);
    });

    const signed = spies.publishSpy.mock.calls[0][0];
    expect(signed.kind).toBe(1);
    expect(signed.content).toBe('Hello feed');
    expect(spies.addSpy).toHaveBeenCalledWith(signed);
    expect(spies.closeSpy).toHaveBeenCalled();
  });

  it('publishes unprotected by default', async () => {
    render(NoteCreateModal, { props: {} });
    const toggle = /** @type {HTMLInputElement} */ (screen.getByTestId('protected-toggle'));
    expect(toggle.checked).toBe(false);
    await typeInto(screen.getByTestId('note-content-input'), 'Hello feed');
    await fireEvent.click(screen.getByTestId('note-publish-button'));
    await waitFor(() => expect(spies.publishSpy).toHaveBeenCalledTimes(1));
    const signed = spies.publishSpy.mock.calls[0][0];
    expect(signed.tags.some((/** @type {string[]} */ t) => t[0] === '-')).toBe(false);
    expect(spies.announceSpy).not.toHaveBeenCalled();
  });

  it('marks the note protected (NIP-70) and reports the accepting relays', async () => {
    spies.publishSpy.mockResolvedValue({
      success: true,
      relays: ['wss://relay.example/'],
      successCount: 1,
      acceptedRelays: ['wss://relay.example/']
    });
    render(NoteCreateModal, { props: {} });
    await fireEvent.click(screen.getByTestId('protected-toggle'));
    await typeInto(screen.getByTestId('note-content-input'), 'Only here');
    await fireEvent.click(screen.getByTestId('note-publish-button'));
    await waitFor(() => expect(spies.publishSpy).toHaveBeenCalledTimes(1));
    const signed = spies.publishSpy.mock.calls[0][0];
    expect(signed.tags).toContainEqual(['-']);
    expect(spies.announceSpy).toHaveBeenCalledWith(
      expect.objectContaining({ done: true, acceptedRelays: ['wss://relay.example/'] })
    );
    expect(spies.closeSpy).toHaveBeenCalled();
  });

  it('keeps the modal open with a clear message when no relay accepts protected notes', async () => {
    spies.publishSpy.mockResolvedValue({
      success: false,
      relays: [],
      successCount: 0,
      acceptedRelays: []
    });
    render(NoteCreateModal, { props: {} });
    await fireEvent.click(screen.getByTestId('protected-toggle'));
    await typeInto(screen.getByTestId('note-content-input'), 'Only here');
    await fireEvent.click(screen.getByTestId('note-publish-button'));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/Protected|Geschützt/)
    );
    expect(spies.closeSpy).not.toHaveBeenCalled();
  });

  it('passes mentioned pubkeys to publishEvent so the outbox reaches their read relays', async () => {
    render(NoteCreateModal, { props: {} });
    const alice = 'a'.repeat(64);
    await typeInto(screen.getByTestId('note-content-input'), `hi nostr:${nip19.npubEncode(alice)}`);
    await fireEvent.click(screen.getByTestId('note-publish-button'));
    await waitFor(() => expect(spies.publishSpy).toHaveBeenCalledTimes(1));
    const [signed, tagged] = spies.publishSpy.mock.calls[0];
    expect(signed.tags).toContainEqual(['p', alice]);
    expect(tagged).toEqual([alice]);
  });

  it('adds the community h-tag when composing with a community', async () => {
    render(NoteCreateModal, { props: { communityPubkey: COMMUNITY } });

    await typeInto(screen.getByTestId('note-content-input'), 'Community note');
    await fireEvent.click(screen.getByTestId('note-publish-button'));

    await waitFor(() => {
      expect(spies.publishSpy).toHaveBeenCalledTimes(1);
    });

    const signed = spies.publishSpy.mock.calls[0][0];
    expect(signed.tags).toContainEqual(['h', COMMUNITY]);
  });

  it('does not add an h-tag without community context', async () => {
    render(NoteCreateModal, { props: {} });

    await typeInto(screen.getByTestId('note-content-input'), 'Global note');
    await fireEvent.click(screen.getByTestId('note-publish-button'));

    await waitFor(() => {
      expect(spies.publishSpy).toHaveBeenCalledTimes(1);
    });

    const signed = spies.publishSpy.mock.calls[0][0];
    expect(signed.tags.some((/** @type {string[]} */ t) => t[0] === 'h')).toBe(false);
  });

  it('shows an error and does not publish when logged out', async () => {
    spies.activeUser = null;
    render(NoteCreateModal, { props: {} });

    await typeInto(screen.getByTestId('note-content-input'), 'No login');
    await fireEvent.click(screen.getByTestId('note-publish-button'));

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(spies.publishSpy).not.toHaveBeenCalled();
  });

  it('shows an error and stays open when the publish reaches no relay', async () => {
    spies.publishSpy = vi.fn().mockResolvedValue({ success: false, relays: [], successCount: 0 });
    render(NoteCreateModal, { props: {} });

    await typeInto(screen.getByTestId('note-content-input'), 'Nowhere to go');
    await fireEvent.click(screen.getByTestId('note-publish-button'));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
    expect(spies.closeSpy).not.toHaveBeenCalled();
  });

  it('surfaces sign errors and re-enables the form', async () => {
    spies.signEventSpy = vi.fn().mockRejectedValue(new Error('sign refused'));
    render(NoteCreateModal, { props: {} });

    await typeInto(screen.getByTestId('note-content-input'), 'Will fail');
    await fireEvent.click(screen.getByTestId('note-publish-button'));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('sign refused');
    });
    expect(spies.publishSpy).not.toHaveBeenCalled();
    const submit = /** @type {HTMLButtonElement} */ (screen.getByTestId('note-publish-button'));
    expect(submit.disabled).toBe(false);
  });

  it('inserts an emoji picked from the emoji picker and closes the picker', async () => {
    render(NoteCreateModal);
    expect(screen.queryByTestId('emoji-picker-stub')).toBeNull();
    await fireEvent.click(screen.getByTestId('note-emoji-button'));
    await fireEvent.click(screen.getByTestId('emoji-picker-stub'));

    expect(screen.getByTestId('note-content-input').textContent).toContain('🔥');
    expect(screen.queryByTestId('emoji-picker-stub')).toBeNull();
  });

  it('publishes a NIP-30 emoji tag for a custom emoji in the text', async () => {
    render(NoteCreateModal);
    await typeInto(screen.getByTestId('note-content-input'), 'Yay :party:');
    await fireEvent.click(screen.getByTestId('note-publish-button'));

    await waitFor(() => expect(spies.signEventSpy).toHaveBeenCalled());
    expect(spies.signEventSpy.mock.calls[0][0].tags).toContainEqual([
      'emoji',
      'party',
      'https://e.example/party.png'
    ]);
  });
});
