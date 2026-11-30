// @ts-nocheck
/**
 * InlineRsvp — an RSVP only tells others whether you're coming; it is NOT a
 * registration with the organizer (GitHub edufeed-org/edufeed-app#10). Every
 * surface that renders InlineRsvp must say so: the full hint in the default
 * layout, a short hint (full text as tooltip) in the compact layout.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { of } from 'rxjs';
import * as m from '$lib/paraglide/messages';

const h = vi.hoisted(() => ({
  user: null,
  rsvps: [],
  createRsvp: vi.fn(),
  deleteEvent: vi.fn(async () => ({ success: true }))
}));
vi.mock('$lib/stores/accounts.svelte', () => ({
  useActiveUser: () => () => h.user
}));
vi.mock('$lib/stores/calendar-actions.svelte', () => ({
  useCalendarActions: () => ({ createRsvp: h.createRsvp })
}));
vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  eventStore: { model: () => of(h.rsvps) }
}));
vi.mock('$lib/loaders/rsvp.js', () => ({
  calendarEventRsvpLoader: () => of()
}));

vi.mock('$lib/helpers/eventDeletion.js', () => ({ deleteEvent: h.deleteEvent }));

const { default: InlineRsvp } = await import('$lib/components/calendar/InlineRsvp.svelte');

const calendarEvent = {
  id: 'e'.repeat(64),
  kind: 31923,
  pubkey: 'b'.repeat(64),
  created_at: 1_700_000_000,
  content: '',
  tags: [
    ['d', 'ev1'],
    ['title', 'Workshop'],
    ['start', '2000000000']
  ]
};

describe('InlineRsvp not-a-registration hint', () => {
  beforeEach(() => {
    h.user = { pubkey: 'a'.repeat(64) };
  });

  it('shows the full hint in the default layout', () => {
    render(InlineRsvp, { calendarEvent });
    const hint = screen.getByTestId('rsvp-hint');
    expect(hint.textContent.trim()).toBe(m.rsvp_not_registration_hint());
  });

  it('shows the short hint with the full text as tooltip in the compact layout', () => {
    render(InlineRsvp, { calendarEvent, compact: true, size: 'sm' });
    const hint = screen.getByTestId('rsvp-hint');
    expect(hint.textContent.trim()).toBe(m.rsvp_not_registration_hint_short());
    expect(hint.getAttribute('title')).toBe(m.rsvp_not_registration_hint());
  });

  it('shows the hint to logged-out visitors too', () => {
    h.user = null;
    render(InlineRsvp, { calendarEvent });
    expect(screen.getByText(m.inline_rsvp_login_prompt(), { exact: false })).toBeTruthy();
    expect(screen.getByTestId('rsvp-hint').textContent.trim()).toBe(m.rsvp_not_registration_hint());
  });
});

describe('InlineRsvp withdraw', () => {
  const me = 'a'.repeat(64);
  const rsvp = (id, status, created_at) => ({
    id,
    kind: 31925,
    pubkey: me,
    created_at,
    content: '',
    tags: [
      ['d', id],
      ['a', `31923:${'b'.repeat(64)}:ev1`],
      ['status', status]
    ]
  });

  beforeEach(() => {
    h.user = { pubkey: me };
    h.createRsvp.mockClear();
    h.deleteEvent.mockClear();
    h.rsvps = [rsvp('old', 'declined', 100), rsvp('new', 'accepted', 200)];
  });

  it('clicking the selected status deletes every RSVP of the user instead of signing it again', async () => {
    render(InlineRsvp, { calendarEvent });
    await fireEvent.click(screen.getByRole('button', { pressed: true }));
    await waitFor(() => expect(h.deleteEvent).toHaveBeenCalledTimes(1));
    const [event, user, opts] = h.deleteEvent.mock.calls[0];
    expect(event.id).toBe('new');
    expect(user).toBe(h.user);
    expect(opts.extraEvents.map((e) => e.id)).toEqual(['old']);
    expect(h.createRsvp).not.toHaveBeenCalled();
  });

  it('clicking another status still publishes an RSVP', async () => {
    render(InlineRsvp, { calendarEvent });
    await fireEvent.click(screen.getByLabelText('RSVP as Maybe'));
    await waitFor(() => expect(h.createRsvp).toHaveBeenCalledTimes(1));
    expect(h.createRsvp.mock.calls[0][1]).toBe('tentative');
    expect(h.deleteEvent).not.toHaveBeenCalled();
  });

  it('keeps the clicked button intact while signing: spinner inside, no loading class on the button', async () => {
    h.createRsvp.mockReturnValueOnce(new Promise(() => {}));
    render(InlineRsvp, { calendarEvent });
    const button = screen.getByLabelText('RSVP as Maybe');
    await fireEvent.click(button);
    await waitFor(() => expect(button.querySelector('.loading-spinner')).toBeTruthy());
    expect(button.classList.contains('loading')).toBe(false);
  });
});
