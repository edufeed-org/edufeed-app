/** @vitest-environment node */
import { describe, it, expect } from 'vitest';
import { requestJoinOnOpen, takeJoinOnOpen } from '../groups/call-join-on-open.js';

const a = { id: 'g1', relay: 'wss://groups.example' };
const b = { id: 'g2', relay: 'wss://groups.example' };

describe('join on open', () => {
  it('is taken once, by the channel it was asked for', () => {
    requestJoinOnOpen(a, 1000);
    expect(takeJoinOnOpen(b, 1500)).toBe(false);
    expect(takeJoinOnOpen(a, 1500)).toBe(true);
    expect(takeJoinOnOpen(a, 1600)).toBe(false);
  });

  it('lapses when the channel opens much later', () => {
    requestJoinOnOpen(a, 1000);
    expect(takeJoinOnOpen(a, 1000 + 60_000)).toBe(false);
  });

  it('knows a community endpoint and its plain host as one channel', () => {
    requestJoinOnOpen(a, 1000);
    expect(takeJoinOnOpen({ id: 'g1', relay: 'wss://Groups.example/c/root1' }, 1500)).toBe(true);
  });

  it('is false when nothing was asked', () => {
    expect(takeJoinOnOpen(a)).toBe(false);
  });
});
