/**
 * The clipboard text for a selection of chat messages: one message is its
 * bare text; several get sender and time each, oldest first.
 * @param {any[]} messages
 * @param {(message: any) => { name: string, time: string, text: string }} describe
 */
export function formatMessagesForCopy(messages, describe) {
  if (messages.length === 1) return describe(messages[0]).text;
  return messages
    .toSorted((a, b) => a.created_at - b.created_at)
    .map(describe)
    .map(({ name, time, text }) => `${name} (${time}): ${text}`)
    .join('\n');
}
