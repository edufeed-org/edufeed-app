/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { formatMessagesForCopy } from '$lib/helpers/chat-selection.js';

const describeMessage = (/** @type {any} */ msg) => ({
  name: msg.pubkey,
  time: `t${msg.created_at}`,
  text: msg.content
});

describe('formatMessagesForCopy', () => {
  it('copies a single message as its bare text', () => {
    expect(
      formatMessagesForCopy([{ pubkey: 'Ada', created_at: 1, content: 'hi' }], describeMessage)
    ).toBe('hi');
  });

  it('names sender and time per message, oldest first', () => {
    expect(
      formatMessagesForCopy(
        [
          { pubkey: 'Bob', created_at: 2, content: 'second' },
          { pubkey: 'Ada', created_at: 1, content: 'first' }
        ],
        describeMessage
      )
    ).toBe('Ada (t1): first\nBob (t2): second');
  });
});
