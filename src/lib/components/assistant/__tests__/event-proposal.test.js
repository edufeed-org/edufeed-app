/** @vitest-environment node */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const openModal = vi.fn();
const goto = vi.fn();
vi.mock('$app/navigation', () => ({ goto: (/** @type {any[]} */ ...a) => goto(...a) }));
vi.mock('$app/paths', () => ({ resolve: (/** @type {string} */ p) => p }));
vi.mock('$lib/stores/modal.svelte.js', () => ({
  modalStore: { openModal: (/** @type {any[]} */ ...a) => openModal(...a) }
}));

const { eventDraft, openEventForm, planCallInChannel } = await import('../event-proposal.js');
const { pendingMeeting, clearPendingMeeting } = await import(
  '$lib/stores/pending-meeting.svelte.js'
);
const { termiLauncher } = await import('$lib/stores/termi-launcher.svelte.js');
const { calendarDraftToFormData } = await import('$lib/helpers/forms/calendar-output.js');

const C = 'a'.repeat(64);

describe('event proposal', () => {
  beforeEach(() => {
    openModal.mockClear();
    goto.mockClear();
    clearPendingMeeting();
  });

  it('a timed proposal comes back out of the form mapping with the same wall clock', () => {
    const draft = eventDraft(
      {
        title: 'Edufeed-Call',
        start: '2026-12-02T10:30',
        end: '2026-12-02T11:30',
        location: 'https://x',
        description: 'd'
      },
      'Europe/Berlin'
    );
    expect(draft.kind).toBe(31923);
    const form = calendarDraftToFormData(draft);
    expect(form).toMatchObject({
      title: 'Edufeed-Call',
      summary: 'd',
      startDate: '2026-12-02',
      startTime: '10:30',
      endDate: '2026-12-02',
      endTime: '11:30',
      startTimezone: 'Europe/Berlin',
      location: 'https://x'
    });
  });

  it('an all-day proposal is kind 31922 with an exclusive end', () => {
    const draft = eventDraft(
      { title: 'x', start: '2026-12-02', end: '2026-12-03' },
      'Europe/Berlin'
    );
    expect(draft.kind).toBe(31922);
    expect(draft.tags).toContainEqual(['end', '2026-12-04']);
    expect(calendarDraftToFormData(draft)).toMatchObject({
      startDate: '2026-12-02',
      endDate: '2026-12-03'
    });
  });

  it('"Termin anlegen" opens the calendar form with the draft and the community', () => {
    openEventForm({ title: 'x', start: '2026-12-02T10:30', community: C });
    const [type, props] = openModal.mock.calls[0];
    expect(type).toBe('calendarEvent');
    expect(props).toMatchObject({ mode: 'create', communityPubkey: C });
    expect(props.prefillDraft.tags).toContainEqual(['title', 'x']);
  });

  it('"Als Call im Kanal planen" parks the draft, closes the window and goes to the channels', () => {
    termiLauncher.open = true;
    planCallInChannel({ title: 'x', start: '2026-12-02T10:30', community: C });
    expect(pendingMeeting.draft?.kind).toBe(31923);
    expect(pendingMeeting.title).toBe('x');
    expect(termiLauncher.open).toBe(false);
    expect(goto.mock.calls[0][0]).toMatch(/^\/c\/npub1[0-9a-z]+\?view=channels$/);
    expect(openModal).not.toHaveBeenCalled();
  });
});
