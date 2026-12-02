/** @vitest-environment jsdom */
// The "new messages" line: every chat surface passes the id of the first
// unread message and the list draws the line above that row.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import ChatMessageList from '../ChatMessageList.svelte';

const row = createRawSnippet((/** @type {() => any} */ msg) => ({
  render: () => `<p data-testid="row">${msg().id}</p>`
}));
/** @type {any[]} */
const items = [
  { type: 'separator', date: '1. Jan.' },
  { type: 'message', message: { id: 'a' } },
  { type: 'message', message: { id: 'b' } }
];

describe('ChatMessageList unread line', () => {
  it('draws the line directly above the first unread message', () => {
    render(ChatMessageList, { items, row, unreadFromId: 'b' });
    const line = screen.getByTestId('chat-unread-divider');
    expect(line.nextElementSibling?.textContent).toBe('b');
    expect(line.getAttribute('role')).toBe('separator');
  });

  it('draws nothing without an unread message', () => {
    render(ChatMessageList, { items, row });
    expect(screen.queryByTestId('chat-unread-divider')).toBeNull();
    expect(screen.getAllByTestId('row')).toHaveLength(2);
  });
});
