/**
 * What the DM thread and the community chat needed before they could use the
 * one composer: an emoji picker button, the name in the reply strip, and a
 * paste-only file mode (legacy NIP-04 threads have no file message).
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';

import ChatComposer from '../ChatComposer.svelte';

vi.mock('$lib/stores/profile-map.svelte.js', () => ({
  useProfileMap: () => () => new Map()
}));
vi.mock('$lib/stores/mention-candidates.svelte.js', () => ({
  useMentionCandidates: () => () => []
}));
vi.mock('$lib/components/shared/EmojiPicker.svelte', async () => ({
  default: (await import('./fixtures/EmojiPickerStub.svelte')).default
}));

const baseProps = { value: '', placeholder: 'write…', onSubmit: () => {} };

describe('ChatComposer shared features', () => {
  it('opens the emoji picker from its button and closes it after a pick', async () => {
    const { getByTestId, queryByTestId } = render(ChatComposer, {
      props: { ...baseProps, testid: 'field' }
    });
    expect(queryByTestId('emoji-picker-stub')).toBeNull();
    await fireEvent.click(getByTestId('chat-emoji-button'));
    await fireEvent.click(getByTestId('emoji-picker-stub'));
    await tick();
    expect(queryByTestId('emoji-picker-stub')).toBeNull();
    expect(getByTestId('field').textContent).toContain('🔥');
  });

  it('names who is being answered in the reply strip', () => {
    const { getByTestId } = render(ChatComposer, {
      props: { ...baseProps, replyTo: { content: 'Bis morgen', name: 'Paula' } }
    });
    expect(getByTestId('chat-reply-strip').textContent).toMatch(/Paula\s*Bis morgen/);
  });

  it('paste-only: no attach button, a pasted file still reaches the caller', async () => {
    const onAttachFiles = vi.fn();
    const { getByTestId, queryByTestId } = render(ChatComposer, {
      props: { ...baseProps, onAttachFiles, pasteOnly: true, testid: 'field' }
    });
    expect(queryByTestId('chat-attach-button')).toBeNull();
    const file = new File(['x'], 'a.png', { type: 'image/png' });
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { files: [file], getData: () => '' } });
    getByTestId('field').dispatchEvent(event);
    await tick();
    expect(onAttachFiles).toHaveBeenCalledWith([file]);
  });
});
