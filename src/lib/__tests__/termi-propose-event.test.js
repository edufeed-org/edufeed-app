/** @vitest-environment node */
import { describe, it, expect, vi } from 'vitest';
import { TOOL_REGISTRY, eventOf } from '$lib/termi/tool-registry.js';

const C = 'a'.repeat(64);

describe('propose_event', () => {
  it('eventOf keeps a valid proposal and drops what the form cannot take', () => {
    expect(
      eventOf({
        event: {
          title: ' Call ',
          start: '2026-12-02T10:30',
          end: '2026-12-02T11:30',
          location: 'x'
        },
        community: C
      })
    ).toEqual({
      title: 'Call',
      start: '2026-12-02T10:30',
      end: '2026-12-02T11:30',
      location: 'x',
      community: C
    });
    expect(eventOf({ event: { title: 'x', start: 'morgen' } })).toBeNull();
    expect(eventOf({ event: { start: '2026-12-02' } })).toBeNull();
    // an end before the start, an end of the other kind, a community that is no pubkey
    const loose = eventOf({
      event: { title: 'x', start: '2026-12-02T10:30', end: '2026-12-02T09:00' },
      community: 'npub1x'
    });
    expect(loose).toEqual({ title: 'x', start: '2026-12-02T10:30' });
    expect(
      eventOf({ event: { title: 'x', start: '2026-12-02T10:30', end: '2026-12-03' } })?.end
    ).toBe(undefined);
  });

  it('toActions: one button without a community, two with one, the call only for a timed event', () => {
    const openEvent = vi.fn();
    const planCall = vi.fn();
    const ctx = /** @type {any} */ ({ openEvent, planCall });
    const { toActions } = TOOL_REGISTRY.propose_event;
    const plain = toActions?.({ event: { title: 'x', start: '2026-12-02T10:30' } }, ctx) ?? [];
    expect(plain.map((a) => a.label)).toEqual(['Termin anlegen']);
    const both =
      toActions?.({ event: { title: 'x', start: '2026-12-02T10:30' }, community: C }, ctx) ?? [];
    expect(both).toHaveLength(2);
    both[0].run?.();
    both[1].run?.();
    expect(openEvent).toHaveBeenCalledWith({ title: 'x', start: '2026-12-02T10:30', community: C });
    expect(planCall).toHaveBeenCalledTimes(1);
    expect(
      toActions?.({ event: { title: 'x', start: '2026-12-02' }, community: C }, ctx)
    ).toHaveLength(1);
    expect(toActions?.({ problems: 'x' }, ctx)).toEqual([]);
    // a host without the form shows nothing
    expect(
      toActions?.({ event: { title: 'x', start: '2026-12-02' } }, /** @type {any} */ ({}))
    ).toEqual([]);
  });

  it('persist keeps the shape toActions reads', () => {
    const out = { event: { title: 'x', start: '2026-12-02T10:30', junk: 1 }, community: C };
    const kept = TOOL_REGISTRY.propose_event.persist(out);
    expect(kept).toEqual({ event: { title: 'x', start: '2026-12-02T10:30' }, community: C });
    expect(eventOf(kept)).toEqual(eventOf(out));
  });
});
