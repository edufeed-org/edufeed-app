// @ts-nocheck
/**
 * CommentInput tests — covers two independent concerns:
 *
 *  1. Preview/Write toggle (NAST-rendered preview pane).
 *  2. URL-rooted (page-note) parent handling: when `rootUrl` is provided and
 *     there is no `parentItem`, CommentFactory.create is invoked with a
 *     CommentExternalPointer so applesauce-common emits NIP-22-compliant
 *     ["I", url] + ["K", "web"] root tags (and matching lowercase "i"/"k"
 *     parent tags for top-level posts).
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/svelte';

// --- Module-level mocks (shared across both describe blocks) ---

const createMock = vi.hoisted(() => vi.fn(async () => ({ tags: [] })));
const replyMock = vi.hoisted(() => vi.fn(async () => ({ tags: [] })));
const signMock = vi.hoisted(() =>
  vi.fn(async (/** @type {any} */ draft) => ({
    ...draft,
    id: 'signed-id',
    pubkey: 'me',
    created_at: 1700000000,
    sig: 'sig'
  }))
);

vi.mock('$lib/helpers/event-factory.js', () => ({
  finalizeDraft: vi.fn(async (draft) => await draft)
}));

vi.mock('applesauce-common/factories', () => ({
  CommentFactory: { create: createMock },
  NoteFactory: { reply: replyMock }
}));

vi.mock('$lib/services/publish-service.js', () => ({
  publishEventOptimistic: vi.fn()
}));

vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  eventStore: { add: vi.fn() },
  // reached through ComposerInput → MentionAutocomplete → ProfileAvatar
  pool: { request: vi.fn() }
}));

vi.mock(
  '$lib/stores/mention-candidates.svelte.js',
  () => import('./fixtures/mention-candidates-mock.svelte.js')
);
vi.mock('$lib/stores/profile-map.svelte.js', () => ({ useProfileMap: () => () => new Map() }));

/**
 * Type into the contenteditable composer the way a keyboard would.
 * @param {HTMLElement} editor
 * @param {string} text
 */
async function typeInto(editor, text) {
  editor.textContent = text;
  await fireEvent.input(editor);
}

vi.mock('$lib/paraglide/messages', async (importOriginal) => ({
  ...(await importOriginal()),
  article_editor_tab_write: () => 'Write',
  article_editor_tab_preview: () => 'Preview',
  comments_input_post_button: () => 'Post',
  comments_input_posting: () => 'Posting…',
  comments_input_cancel_button: () => 'Cancel',
  comments_input_generic_error: () => 'Error posting comment'
}));

// NostrIdentifier (used by NostrContentRenderer for mentions) pulls in stores
// and loaders we don't need for these tests. Stub it.
vi.mock('$lib/components/shared/NostrIdentifier.svelte', () => ({
  default: vi.fn()
}));

vi.mock('$lib/helpers/image-proxy.js', () => ({
  getProxiedImageUrl: (url) => url
}));

import CommentInput from '../comments/CommentInput.svelte';
import { publishEventOptimistic } from '$lib/services/publish-service.js';

// --- Stubs ---

const stubRoot = {
  id: 'root1',
  pubkey: 'p1',
  kind: 1063,
  tags: [],
  content: '',
  created_at: 0,
  sig: ''
};
const stubUser = {
  pubkey: 'u1',
  signer: { signEvent: vi.fn() }
};
const activeUser = { signer: { signEvent: signMock }, pubkey: 'me' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('CommentInput preview/write toggle', () => {
  it('renders the composer editor by default (Write tab active)', () => {
    const { getByTestId, queryByTestId } = render(CommentInput, {
      props: { rootEvent: stubRoot, activeUser: stubUser }
    });
    expect(getByTestId('comment-input')).toBeTruthy();
    expect(queryByTestId('comment-preview')).toBeNull();
  });

  it('switches to preview pane when Preview tab clicked', async () => {
    const { getByTestId, queryByTestId, getByRole } = render(CommentInput, {
      props: { rootEvent: stubRoot, activeUser: stubUser }
    });
    const textarea = getByTestId('comment-input');
    await typeInto(textarea, 'Hello #world');

    await fireEvent.click(getByRole('button', { name: 'Preview' }));

    expect(getByTestId('comment-preview')).toBeTruthy();
    expect(queryByTestId('comment-input')).toBeNull();
  });

  it('renders parsed content in the preview pane (URL becomes link)', async () => {
    const { getByTestId, getByRole } = render(CommentInput, {
      props: { rootEvent: stubRoot, activeUser: stubUser }
    });
    const textarea = getByTestId('comment-input');
    await typeInto(textarea, 'See https://example.com/page');

    await fireEvent.click(getByRole('button', { name: 'Preview' }));

    // applesauce-content's default pipeline parses URLs into link nodes →
    // NostrContentRenderer wraps them in <a class="link link-primary">.
    // Asserting the anchor confirms NAST rendering is active (vs raw text echo).
    const preview = getByTestId('comment-preview');
    const link = preview.querySelector('a[href="https://example.com/page"]');
    expect(link).toBeTruthy();
    expect(link?.classList.contains('link-primary')).toBe(true);
  });

  it('preserves content when toggling back to Write', async () => {
    const { getByTestId, getByRole } = render(CommentInput, {
      props: { rootEvent: stubRoot, activeUser: stubUser }
    });
    const textarea = /** @type {HTMLTextAreaElement} */ (getByTestId('comment-input'));
    await typeInto(textarea, 'draft');

    await fireEvent.click(getByRole('button', { name: 'Preview' }));
    await fireEvent.click(getByRole('button', { name: 'Write' }));

    const restored = /** @type {HTMLTextAreaElement} */ (getByTestId('comment-input'));
    expect(restored.textContent).toBe('draft');
  });

  it('shows placeholder when previewing empty content', async () => {
    const { getByText, getByRole } = render(CommentInput, {
      props: { rootEvent: stubRoot, activeUser: stubUser, placeholder: 'Say hi' }
    });
    await fireEvent.click(getByRole('button', { name: 'Preview' }));
    expect(getByText('Say hi')).toBeTruthy();
  });
});

describe('CommentInput URL-rooted (page note) posting', () => {
  it('passes a CommentExternalPointer when rootUrl is set and parentItem is null', async () => {
    const url = 'https://example.com/article';
    const { getByTestId } = render(CommentInput, {
      props: { rootUrl: url, parentItem: null, activeUser }
    });

    const textarea = /** @type {HTMLTextAreaElement} */ (getByTestId('comment-input'));
    await typeInto(textarea, 'hello world');
    await fireEvent.submit(/** @type {HTMLFormElement} */ (textarea.closest('form')));

    expect(createMock).toHaveBeenCalledOnce();
    const [parent, content] = /** @type {any[]} */ (createMock.mock.calls[0]);
    expect(parent).toEqual({ type: 'external', identifier: url, kind: 'web' });
    expect(content).toBe('hello world');
  });

  it('passes the parent comment event when parentItem is provided (reply path)', async () => {
    const url = 'https://example.com/article';
    const parentItem = {
      id: 'page-note-1',
      kind: 1111,
      pubkey: 'p1',
      tags: [
        ['I', url],
        ['K', 'web']
      ],
      created_at: 1700000000,
      content: 'top-level note'
    };

    const { getByTestId } = render(CommentInput, {
      props: { rootUrl: url, parentItem, activeUser }
    });

    const textarea = /** @type {HTMLTextAreaElement} */ (getByTestId('comment-input'));
    await typeInto(textarea, 'reply');
    await fireEvent.submit(/** @type {HTMLFormElement} */ (textarea.closest('form')));

    expect(createMock).toHaveBeenCalledOnce();
    const [parent] = /** @type {any[]} */ (createMock.mock.calls[0]);
    expect(parent).toBe(parentItem);
  });

  it('still uses rootEvent path when no rootUrl is provided (back-compat)', async () => {
    const rootEvent = {
      id: 'evt1',
      kind: 30142,
      pubkey: 'p1',
      tags: [['d', 'res-1']],
      created_at: 1700000000,
      content: ''
    };

    const { getByTestId } = render(CommentInput, {
      props: { rootEvent, parentItem: null, activeUser }
    });

    const textarea = /** @type {HTMLTextAreaElement} */ (getByTestId('comment-input'));
    await typeInto(textarea, 'hi');
    await fireEvent.submit(/** @type {HTMLFormElement} */ (textarea.closest('form')));

    expect(createMock).toHaveBeenCalledOnce();
    const [parent] = /** @type {any[]} */ (createMock.mock.calls[0]);
    expect(parent).toBe(rootEvent);
  });

  it('dedupes tagged pubkeys: parent author mentioned in the reply is passed once', async () => {
    const parentAuthor = 'p'.repeat(64);
    createMock.mockResolvedValueOnce({ tags: [['p', parentAuthor]] });
    const { getByTestId } = render(CommentInput, {
      props: { rootEvent: { ...stubRoot, pubkey: parentAuthor }, activeUser }
    });
    const editor = getByTestId('comment-input');
    await typeInto(editor, 'reply');
    await fireEvent.submit(/** @type {HTMLFormElement} */ (editor.closest('form')));
    await new Promise((r) => setTimeout(r, 0));
    expect(publishEventOptimistic.mock.calls[0][1]).toEqual([parentAuthor]);
  });

  it('adds mentioned pubkeys from the signed comment to the outbox list', async () => {
    const alice = 'a'.repeat(64);
    createMock.mockResolvedValueOnce({ tags: [['p', alice]] });
    const { getByTestId } = render(CommentInput, {
      props: { rootEvent: stubRoot, activeUser }
    });
    const editor = getByTestId('comment-input');
    await typeInto(editor, 'hi');
    await fireEvent.submit(/** @type {HTMLFormElement} */ (editor.closest('form')));
    await new Promise((r) => setTimeout(r, 0));
    expect(publishEventOptimistic.mock.calls[0][1]).toEqual(['p1', alice]);
  });
});

describe('CommentInput under kind 1 notes (NIP-10)', () => {
  const note = { id: 'note1', pubkey: 'p1', kind: 1, tags: [], content: '', created_at: 0 };

  /** @param {any} props */
  async function post(props) {
    const { getByTestId } = render(CommentInput, { props: { activeUser, ...props } });
    const editor = getByTestId('comment-input');
    await typeInto(editor, 'hi');
    await fireEvent.submit(/** @type {HTMLFormElement} */ (editor.closest('form')));
  }

  it('answers a kind 1 note with a kind 1 reply, not a comment', async () => {
    await post({ rootEvent: note });
    expect(replyMock).toHaveBeenCalledWith(note, 'hi');
    expect(createMock).not.toHaveBeenCalled();
  });

  it('answers a kind 1 reply under the note with a kind 1 reply to that reply', async () => {
    const parentItem = { ...note, id: 'reply1', tags: [['e', 'note1', '', 'root']], replies: [] };
    await post({ rootEvent: note, parentItem });
    expect(replyMock).toHaveBeenCalledWith(parentItem, 'hi');
    expect(createMock).not.toHaveBeenCalled();
  });

  it('answers a kind 1111 comment under a note with a comment', async () => {
    const parentItem = { ...note, id: 'c1', kind: 1111, tags: [['E', 'note1']] };
    await post({ rootEvent: note, parentItem });
    expect(createMock).toHaveBeenCalledWith(parentItem, 'hi');
    expect(replyMock).not.toHaveBeenCalled();
  });
});
