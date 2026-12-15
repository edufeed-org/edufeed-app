// @ts-nocheck
/**
 * The picker is a fixed overlay opened from inside a chat row. The row's
 * header has `opacity-70`, which makes it a stacking context: the overlay
 * was drawn at 70 % and the rows after it painted over it. It mounts at the
 * app root instead (inside an open <dialog>, at that dialog).
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';

vi.mock('$lib/stores/reactions.svelte.js', () => ({ reactionsStore: { react: vi.fn() } }));
vi.mock('$lib/stores/user-emoji-sets.svelte.js', () => ({ useUserEmojiSets: () => () => [] }));
vi.mock('$lib/components/shared/EmojiPicker.svelte', () => ({ default: function Stub() {} }));

import ReactionPicker from '../reactions/ReactionPicker.svelte';

/** An app root with a see-through row inside, like a chat message header. */
function host(wrapper = 'div') {
  const root = document.createElement('div');
  const outer = document.createElement(wrapper);
  const row = document.createElement('div');
  row.style.opacity = '0.7';
  outer.append(row);
  root.append(outer);
  document.body.append(root);
  return { root, outer, row };
}

/** The overlay, wherever it mounted. */
const picker = () => document.querySelector('[data-testid="reaction-picker"]');

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('ReactionPicker', () => {
  it('mounts at the app root, not inside the row that opened it', () => {
    const { root, row } = host();
    render(ReactionPicker, { target: row, props: { onClose: vi.fn() } });
    expect(picker().parentElement).toBe(root);
    expect(row.contains(picker())).toBe(false);
  });

  it('stays inside an open dialog, which is the top layer', () => {
    const { outer, row } = host('dialog');
    render(ReactionPicker, { target: row, props: { onClose: vi.fn() } });
    expect(picker().parentElement).toBe(outer);
  });

  it('still closes on a backdrop click and is gone after unmount', async () => {
    const { root, row } = host();
    const onClose = vi.fn();
    const r = render(ReactionPicker, { target: row, props: { onClose } });
    await fireEvent.click(picker());
    expect(onClose).toHaveBeenCalledTimes(1);
    r.unmount();
    expect(root.querySelector('[data-testid="reaction-picker"]')).toBeNull();
  });
});
