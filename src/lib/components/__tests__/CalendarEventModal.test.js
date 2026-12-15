// @ts-nocheck
/**
 * CalendarEventModal: the normal calendar-event path (regression) and the
 * "Termin planen" group-meeting mode (M2 of scheduled meetings).
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent } from '@testing-library/svelte';
import { tick } from 'svelte';
import { of } from 'rxjs';
import * as m from '$lib/paraglide/messages';

const ME = 'a'.repeat(64);
const MEMBER = 'b'.repeat(64);
const GUEST_URL = 'https://app.example/call/x#' + 'C'.repeat(22);

const h = vi.hoisted(() => {
  const user = new (class Account {
    pubkey = 'a'.repeat(64);
    signer = {
      signEvent: async (e) => e,
      nip44: { encrypt: async (_pk, t) => t, decrypt: async (_pk, c) => c }
    };
  })();
  return {
    user,
    modalStore: {
      activeModal: 'calendarEvent',
      modalProps: {},
      closeModal: () => {},
      openModal: () => {}
    },
    createEvent: null,
    updateEvent: null,
    scheduleGroupMeeting: null,
    sendMeetingInvites: null,
    updateGroupMeeting: null,
    notifyMeetingChange: null,
    showToast: null,
    goto: null,
    poolRelay: null
  };
});
h.createEvent = vi.fn();
h.updateEvent = vi.fn();
h.scheduleGroupMeeting = vi.fn();
h.sendMeetingInvites = vi.fn();
h.updateGroupMeeting = vi.fn();
h.notifyMeetingChange = vi.fn();
h.showToast = vi.fn();
h.goto = vi.fn(async () => {});
h.poolRelay = vi.fn((url) => ({ url }));
h.modalStore.closeModal = vi.fn();

vi.mock('$lib/stores/modal.svelte.js', () => ({ modalStore: h.modalStore }));
vi.mock('$lib/stores/calendar-actions.svelte.js', () => ({
  useCalendarActions: () => ({
    createEvent: (...a) => h.createEvent(...a),
    updateEvent: (...a) => h.updateEvent(...a)
  })
}));
vi.mock('$lib/stores/calendar-management-store.svelte.js', () => ({
  useCalendarManagement: () => ({ calendars: [], addEventToCalendar: vi.fn() })
}));
vi.mock('$lib/helpers/shareable-communities.svelte.js', () => ({
  useShareableCommunities: () => () => []
}));
vi.mock('$lib/stores/share-restrictions.svelte.js', () => ({
  useShareRestrictions: () => () => new Set()
}));
vi.mock('$lib/stores/accounts.svelte', () => ({
  manager: { active: h.user, active$: of(h.user) }
}));
vi.mock('$lib/stores/user-profile.svelte.js', () => ({ useUserProfile: () => () => null }));
// The public calendar entry of a channel meeting (public-meeting.js): its
// relay lookup and the deletion helper are not under test here.
const findPublicCopy = vi.hoisted(() => vi.fn(async () => null));
vi.mock('$lib/groups/public-meeting-lookup.js', () => ({ findPublicCopy }));
const deletePublicCopy = vi.hoisted(() => vi.fn(async () => ({ success: true })));
vi.mock('$lib/helpers/eventDeletion.js', () => ({ deleteEvent: deletePublicCopy }));
vi.mock('$lib/stores/nostr-infrastructure.svelte', () => ({
  pool: { relay: (...a) => h.poolRelay(...a) }
}));
vi.mock('$lib/groups/schedule-meeting.js', () => ({
  scheduleGroupMeeting: (...a) => h.scheduleGroupMeeting(...a),
  sendMeetingInvites: (...a) => h.sendMeetingInvites(...a)
}));
vi.mock('$lib/groups/edit-meeting.js', () => ({
  updateGroupMeeting: (...a) => h.updateGroupMeeting(...a),
  notifyMeetingChange: (...a) => h.notifyMeetingChange(...a)
}));
vi.mock('$lib/helpers/toast', () => ({ showToast: (...a) => h.showToast(...a) }));
vi.mock('$lib/helpers/relay-helper.js', () => ({ getCalendarRelays: () => [] }));
vi.mock('$lib/helpers/nostrUtils.js', () => ({ encodeEventToNaddr: () => 'naddr1test' }));
vi.mock('$app/navigation', () => ({
  goto: (...a) => h.goto(...a),
  invalidateAll: vi.fn(async () => {})
}));
vi.mock('$app/paths', () => ({ resolve: (p) => p }));
vi.mock(
  '$lib/components/calendar/ParticipantsEditor.svelte',
  () => import('./fixtures/ParticipantsEditorStub.svelte')
);
vi.mock(
  '$lib/components/shared/LocationInput.svelte',
  () => import('./fixtures/LocationInputStub.svelte')
);
vi.mock(
  '$lib/components/shared/EuropeanDateInput.svelte',
  () => import('./fixtures/ValueInputStub.svelte')
);
vi.mock(
  '$lib/components/shared/EuropeanTimeInput.svelte',
  () => import('./fixtures/ValueInputStub.svelte')
);
vi.mock(
  '$lib/components/shared/LicensedImageInput.svelte',
  () => import('./__mocks__/EmptyStub.svelte')
);
vi.mock(
  '$lib/components/shared/EditableList.svelte',
  () => import('./fixtures/EditableListStub.svelte')
);
vi.mock(
  '$lib/components/calendar/CalendarSelector.svelte',
  () => import('./__mocks__/EmptyStub.svelte')
);
vi.mock(
  '$lib/components/calendar/CommunitySelector.svelte',
  () => import('./__mocks__/EmptyStub.svelte')
);
vi.mock(
  '$lib/components/forms/FormConceptPicker.svelte',
  () => import('./fixtures/FormConceptPickerStub.svelte')
);
vi.mock('$lib/helpers/educational/vocabResolver.js', () => ({
  resolveVocabField: () => ({
    type: 'concept-picker',
    id: 'educationalLevel',
    label: 'educationalLevel',
    vocab: { address: '39737:pub:educational-level', relay: '' }
  })
}));

import CalendarEventModal from '../calendar/CalendarEventModal.svelte';
import { convertFormDataToEvent, getCurrentTimezone } from '$lib/helpers/calendar.js';

const GROUP_MEETING = {
  pointer: { id: 'g1', relay: 'wss://groups.example/' },
  channelName: 'Arbeitszimmer',
  channelUrl: 'https://app.example/c/npub1x/g/g1',
  memberPubkeys: [ME, MEMBER],
  passesSupported: true
};

const settle = () => new Promise((r) => setTimeout(r, 0));

/** @param {HTMLElement} container @param {string} selector @param {string} value */
async function setInput(container, selector, value) {
  const input = container.querySelector(selector);
  input.value = value;
  await fireEvent.input(input);
}

/** @param {Date} d */
function localIso(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

/** The zone picker's trigger (searchable dropdown). @param {ReturnType<typeof render>} r */
const zoneTrigger = (r) => r.getByTestId('event-timezone').querySelector('[role="combobox"]');

/**
 * Open the zone picker, type `search`, pick the option naming `zone`.
 * @param {ReturnType<typeof render>} r @param {string} search @param {string} zone
 */
async function pickZone(r, search, zone) {
  const box = r.getByTestId('event-timezone');
  await fireEvent.click(zoneTrigger(r));
  await tick();
  const input = box.querySelector(`input[aria-label="${m.skos_dropdown_search()}"]`);
  input.value = search;
  await fireEvent.input(input);
  await tick();
  const options = [...box.querySelectorAll('[role="option"]')];
  // Search narrows the list: far fewer rows than the ~400 zones.
  expect(options.length).toBeLessThan(20);
  const option = options.find((o) => o.textContent.includes(zone.replaceAll('_', ' ')));
  await fireEvent.click(option.querySelector('button'));
  await tick();
}

/** How the picker names a zone. @param {string} zone */
const zoneName = (zone) => zone.replaceAll('_', ' ');

function isoDaysFromNow(days) {
  return localIso(new Date(Date.now() + days * 86400_000));
}

beforeEach(() => {
  vi.clearAllMocks();
  h.modalStore.activeModal = 'calendarEvent';
  h.createEvent.mockImplementation(async () => ({ id: 'ev1', kind: 31922, tags: [] }));
  h.scheduleGroupMeeting.mockImplementation(async () => ({
    event: { id: 'meeting-id' },
    start: 1_800_000_000,
    end: 1_800_003_600,
    guestUrl: GUEST_URL,
    guestStatus: 'created'
  }));
  h.sendMeetingInvites.mockImplementation(async () => ({ sent: 2, failed: [] }));
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: vi.fn(async () => {}) },
    configurable: true
  });
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '');
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
});

describe('CalendarEventModal — normal calendar event (regression)', () => {
  beforeEach(() => {
    h.modalStore.modalProps = { communityPubkey: 'comm', mode: 'create' };
  });

  it('offers no time zone for an all-day event, one once the event has a time', async () => {
    const r = render(CalendarEventModal);
    await tick();
    expect(r.queryByTestId('event-timezone')).toBeNull();
    await fireEvent.click(r.getByText(m.event_modal_type_timed()));
    await tick();
    expect(zoneTrigger(r).textContent).toContain(zoneName(getCurrentTimezone()));
  });

  it('shows the type selector, location and the usual title', () => {
    const r = render(CalendarEventModal);
    expect(r.getByText(m.event_modal_title_create())).toBeTruthy();
    expect(r.getByText(m.event_modal_type_all_day())).toBeTruthy();
    expect(r.getByTestId('location-input')).toBeTruthy();
    expect(r.queryByText(m.meeting_modal_guests_label())).toBeNull();
    expect(r.getByTestId('participants-label').textContent).toBe('');
    expect(r.getByText(m.event_modal_event_title())).toBeTruthy();
    expect(r.getAllByTestId('editable-list').length).toBeGreaterThan(0);
  });

  // GitHub #6: users could not add hashtags (NIP-52 t tags) to events.
  it('offers a hashtag list and submits the added hashtags', async () => {
    const r = render(CalendarEventModal);
    await tick();
    expect(r.getByText(m.event_modal_hashtags_label())).toBeTruthy();
    await setInput(r.container, '#title', 'Sommerfest');
    await fireEvent.click(r.getByTestId('stub-add-hashtag'));
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.createEvent).toHaveBeenCalledTimes(1);
    expect(h.createEvent.mock.calls[0][0].hashtags).toEqual(['Neu']);
  });

  it('pre-fills the hashtags of the edited event and keeps them on save', async () => {
    const start = Math.floor(new Date('2026-11-02T00:00:00Z').getTime() / 1000);
    const existingRawEvent = {
      id: 'e'.repeat(64),
      kind: 31922,
      pubkey: ME,
      tags: [
        ['d', 'x'],
        ['t', 'OER'],
        ['t', 'nostr'],
        ['t', 'oer']
      ]
    };
    h.modalStore.modalProps = {
      communityPubkey: 'comm',
      mode: 'edit',
      existingRawEvent,
      existingEvent: {
        kind: 31922,
        title: 'Fortbildung',
        start,
        hashtags: ['OER', 'nostr', 'oer'],
        references: [],
        participants: []
      }
    };
    h.updateEvent.mockImplementation(async () => ({ id: 'ev1', kind: 31922, tags: [] }));
    const r = render(CalendarEventModal);
    await tick();
    const list = r.getAllByTestId('editable-list').find((el) => el.dataset.itemType === 'hashtag');
    expect(JSON.parse(list.dataset.items)).toEqual(['OER', 'nostr']);
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.updateEvent).toHaveBeenCalledTimes(1);
    expect(h.updateEvent.mock.calls[0][0].hashtags).toEqual(['OER', 'nostr']);
  });

  // NIP-52: a one-day all-day event has no `end` tag. The form still shows
  // its (inclusive) last day — the start day — and, since no end was
  // stored, lets it follow the start like a new event's end.
  it('shows the start day as the end of a one-day all-day event being edited', async () => {
    const start = Math.floor(new Date('2026-11-02T00:00:00Z').getTime() / 1000);
    h.modalStore.modalProps = {
      communityPubkey: 'comm',
      mode: 'edit',
      existingRawEvent: { id: 'e'.repeat(64), kind: 31922, pubkey: ME, tags: [['d', 'x']] },
      existingEvent: {
        kind: 31922,
        title: 'Fortbildung',
        start,
        end: 0,
        hashtags: [],
        references: [],
        participants: []
      }
    };
    const r = render(CalendarEventModal);
    await tick();
    expect(r.container.querySelector('#endDate').value).toBe('2026-11-02');
    await setInput(r.container, '#startDate', '2026-11-04');
    await tick();
    expect(r.container.querySelector('#endDate').value).toBe('2026-11-04');
  });

  // NIP-52: an omitted end_tzid is start_tzid's zone. Editing such an event
  // wrote the editor's own zone as end_tzid, contradicting start_tzid.
  it("keeps start_tzid's zone for the end when the edited event has no end_tzid", async () => {
    const start = Math.floor(new Date('2026-11-02T15:00:00Z').getTime() / 1000);
    h.modalStore.modalProps = {
      communityPubkey: 'comm',
      mode: 'edit',
      existingRawEvent: { id: 'f'.repeat(64), kind: 31923, pubkey: ME, tags: [['d', 'y']] },
      existingEvent: {
        kind: 31923,
        title: 'Webinar',
        start,
        end: start + 3600,
        startTimezone: 'America/New_York',
        hashtags: [],
        references: [],
        participants: []
      }
    };
    h.updateEvent.mockImplementation(async () => ({ id: 'ev3', kind: 31923, tags: [] }));
    const r = render(CalendarEventModal);
    await tick();
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.updateEvent).toHaveBeenCalledTimes(1);
    expect(h.updateEvent.mock.calls[0][0].startTimezone).toBe('America/New_York');
    expect(h.updateEvent.mock.calls[0][0].endTimezone).toBe('America/New_York');
  });

  // The form showed and parsed times in the editor's zone next to the
  // event's start_tzid: a 10:00 New York event read 16:00 in Berlin.
  describe("times in the event's start_tzid", () => {
    const ORIGINAL_TZ = process.env.TZ;
    beforeEach(() => {
      process.env.TZ = 'Europe/Berlin';
    });
    afterEach(() => {
      if (ORIGINAL_TZ === undefined) delete process.env.TZ;
      else process.env.TZ = ORIGINAL_TZ;
    });

    /** @param {number} start @param {number} end @param {string | undefined} zone */
    async function openEdit(start, end, zone) {
      h.modalStore.modalProps = {
        communityPubkey: 'comm',
        mode: 'edit',
        existingRawEvent: { id: 'f'.repeat(64), kind: 31923, pubkey: ME, tags: [['d', 'y']] },
        existingEvent: {
          kind: 31923,
          title: 'Webinar',
          start,
          end,
          startTimezone: zone,
          hashtags: [],
          references: [],
          participants: []
        }
      };
      h.updateEvent.mockImplementation(async () => ({ id: 'ev4', kind: 31923, tags: [] }));
      const r = render(CalendarEventModal);
      await tick();
      return r;
    }

    /** @param {ReturnType<typeof render>} r */
    async function save(r) {
      await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
      await settle();
      expect(h.updateEvent).toHaveBeenCalledTimes(1);
      return convertFormDataToEvent(h.updateEvent.mock.calls[0][0], 'comm');
    }

    it('shows a New York 10:00 event as 10:00 in Berlin and a no-op edit keeps the timestamps', async () => {
      expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Europe/Berlin');
      const start = Date.parse('2026-11-10T15:00:00Z') / 1000; // 10:00 EST
      const r = await openEdit(start, start + 5400, 'America/New_York');
      expect(r.container.querySelector('#startDate').value).toBe('2026-11-10');
      expect(r.container.querySelector('#startTime').value).toBe('10:00');
      expect(r.container.querySelector('#endTime').value).toBe('11:30');
      const saved = await save(r);
      expect(saved.start).toBe(start);
      expect(saved.end).toBe(start + 5400);
      expect(saved.startTimezone).toBe('America/New_York');
    });

    it("shows the event zone's day when it differs from the editor's", async () => {
      const start = Date.parse('2026-11-11T04:30:00Z') / 1000; // 23:30 EST, 05:30 in Berlin
      const r = await openEdit(start, start + 3600, 'America/New_York');
      expect(r.container.querySelector('#startDate').value).toBe('2026-11-10');
      expect(r.container.querySelector('#startTime').value).toBe('23:30');
      expect(r.container.querySelector('#endDate').value).toBe('2026-11-11');
      expect(r.container.querySelector('#endTime').value).toBe('00:30');
      const saved = await save(r);
      expect(saved.start).toBe(start);
      expect(saved.end).toBe(start + 3600);
    });

    // US clocks went forward on 2026-03-08, Berlin's only on 2026-03-29.
    it('keeps the timestamps of an event on the US DST change day', async () => {
      const start = Date.parse('2026-03-08T14:00:00Z') / 1000; // 10:00 EDT, 15:00 CET
      const r = await openEdit(start, start + 3600, 'America/New_York');
      expect(r.container.querySelector('#startTime').value).toBe('10:00');
      const saved = await save(r);
      expect(saved.start).toBe(start);
      expect(saved.end).toBe(start + 3600);
    });

    it('a changed start time is read in the event zone', async () => {
      const start = Date.parse('2026-11-10T15:00:00Z') / 1000;
      const r = await openEdit(start, start + 3600, 'America/New_York');
      await setInput(r.container, '#startTime', '12:00');
      await tick();
      const saved = await save(r);
      expect(saved.start).toBe(Date.parse('2026-11-10T17:00:00Z') / 1000);
    });

    it('shows an end in another zone in the picked zone instead of moving it unseen', async () => {
      // 10:00 New York → 18:00 Berlin (CET): start and end in different zones.
      const start = Date.parse('2026-11-10T15:00:00Z') / 1000;
      const end = Date.parse('2026-11-10T17:00:00Z') / 1000;
      const r = await openEdit(start, end, 'America/New_York');
      h.modalStore.modalProps.existingEvent.endTimezone = 'Europe/Berlin';
      r.unmount();
      const r2 = render(CalendarEventModal);
      await tick();
      expect(r2.container.querySelector('#endTime').value).toBe('18:00');
      await pickZone(r2, 'tokyo', 'Asia/Tokyo');
      // The end keeps its instant: 17:00 UTC is 02:00 in Tokyo, and says so.
      expect(r2.container.querySelector('#endTime').value).toBe('02:00');
      // The start keeps its wall-clock time, as for any zone change.
      expect(r2.container.querySelector('#startTime').value).toBe('10:00');
    });

    it("falls back to the editor's zone for an invalid start_tzid", async () => {
      const start = Date.parse('2026-11-10T15:00:00Z') / 1000;
      const r = await openEdit(start, start + 3600, 'Mars/Olympus');
      expect(r.container.querySelector('#startTime').value).toBe('16:00');
      // The picker names the zone the times are shown in, not nothing.
      expect(zoneTrigger(r).textContent).toContain('Europe/Berlin');
      const saved = await save(r);
      expect(saved.start).toBe(start);
      expect(saved.end).toBe(start + 3600);
    });
  });

  // The default day is the LOCAL date: east of UTC just after midnight,
  // toISOString() still names yesterday (M2 review).
  // (The worker's zone cannot be switched at runtime, so the instant is
  // 22:30 UTC — already the next day anywhere east of UTC, e.g. CEST.)
  it('defaults the start date to the local day, not the UTC day', async () => {
    const day = new Date('2026-10-02T22:30:00Z');
    h.modalStore.modalProps = { ...h.modalStore.modalProps, selectedDate: day };
    const r = render(CalendarEventModal);
    await tick();
    expect(r.container.querySelector('#startDate').value).toBe(localIso(day));
  });

  // GitHub #9: a new event ends the day it starts (the form's all-day end
  // is the inclusive last day, so this is a one-day event there too).
  it('defaults the end date to the start date', async () => {
    const day = new Date('2026-10-05T10:00:00Z');
    h.modalStore.modalProps = { ...h.modalStore.modalProps, selectedDate: day };
    const r = render(CalendarEventModal);
    await tick();
    expect(r.container.querySelector('#endDate').value).toBe(localIso(day));
  });

  it('moves an untouched end date along with the start date', async () => {
    h.modalStore.modalProps = {
      ...h.modalStore.modalProps,
      selectedDate: new Date('2026-10-05T10:00:00Z')
    };
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#startDate', '2026-10-09');
    await tick();
    expect(r.container.querySelector('#endDate').value).toBe('2026-10-09');
  });

  it('keeps a user-chosen end date, but never lets it fall before the start', async () => {
    h.modalStore.modalProps = {
      ...h.modalStore.modalProps,
      selectedDate: new Date('2026-10-05T10:00:00Z')
    };
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#endDate', '2026-10-12');
    await setInput(r.container, '#startDate', '2026-10-07');
    await tick();
    expect(r.container.querySelector('#endDate').value).toBe('2026-10-12');
    await setInput(r.container, '#startDate', '2026-10-15');
    await tick();
    expect(r.container.querySelector('#endDate').value).toBe('2026-10-15');
  });

  it('creates through calendar actions (outbox) and never through the group relay', async () => {
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Sommerfest');
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.createEvent).toHaveBeenCalledTimes(1);
    expect(h.createEvent.mock.calls[0][0].title).toBe('Sommerfest');
    expect(h.createEvent.mock.calls[0][1]).toEqual(['comm']);
    expect(h.goto).toHaveBeenCalledWith('/calendar/event/naddr1test');
    expect(h.scheduleGroupMeeting).not.toHaveBeenCalled();
    expect(h.sendMeetingInvites).not.toHaveBeenCalled();
  });
});

describe('CalendarEventModal — educational attributes (#13, #8)', () => {
  const LEVEL_C = 'https://w3id.org/kim/educationalLevel/level_C';

  /** @param {HTMLElement} container @param {string} id @param {string} value */
  async function choose(container, id, value) {
    const select = container.querySelector(`#${id}`);
    select.value = value;
    await fireEvent.change(select);
    await tick();
  }

  it('creates with the chosen attributes; online relabels the location', async () => {
    h.modalStore.modalProps = { communityPubkey: 'comm', mode: 'create' };
    const r = render(CalendarEventModal);
    await tick();
    expect(r.getByTestId('location-label').textContent).toBe(m.event_modal_location_label());

    await setInput(r.container, '#title', 'OER-Werkstatt');
    await choose(r.container, 'event-attr-registration', 'true');
    await choose(r.container, 'event-attr-price', 'free');
    await choose(r.container, 'event-attr-mode', 'online');
    await fireEvent.click(r.getByTestId('concept-picker-pick'));
    await tick();
    expect(r.getByTestId('location-label').textContent).toBe(m.event_modal_location_label_online());

    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.createEvent).toHaveBeenCalledTimes(1);
    expect(h.createEvent.mock.calls[0][0].attributes).toEqual({
      educationalLevels: [{ id: LEVEL_C, labels: { de: 'Fortbildung', en: 'Advanced training' } }],
      registrationRequired: true,
      price: { amount: '0', currency: 'EUR' },
      attendanceMode: 'online'
    });
  });

  it('pre-fills the attributes in edit mode and saves them unchanged', async () => {
    const attributes = {
      registrationRequired: false,
      price: { amount: '25', currency: 'EUR' },
      attendanceMode: 'mixed',
      educationalLevels: [{ id: LEVEL_C, labels: { de: 'Fortbildung' } }]
    };
    const rawEvent = { id: 'ev1', kind: 31922, pubkey: ME, tags: [['d', 'x']] };
    h.modalStore.modalProps = {
      mode: 'edit',
      existingEvent: {
        id: 'ev1',
        kind: 31922,
        pubkey: ME,
        title: 'Alt',
        start: 2_000_000_000,
        participants: [],
        references: [],
        attributes
      },
      existingRawEvent: rawEvent
    };
    h.updateEvent.mockImplementation(async () => ({ id: 'ev2' }));
    const r = render(CalendarEventModal);
    await tick();
    expect(r.container.querySelector('#event-attr-registration').value).toBe('false');
    expect(r.container.querySelector('#event-attr-price').value).toBe('paid');
    expect(r.container.querySelector('#event-attr-amount').value).toBe('25');
    expect(r.container.querySelector('#event-attr-mode').value).toBe('mixed');

    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.updateEvent).toHaveBeenCalledTimes(1);
    expect(h.updateEvent.mock.calls[0][0].attributes).toEqual(attributes);
  });

  it('offers no attribute fields for a channel meeting', () => {
    h.modalStore.modalProps = { mode: 'create', groupMeeting: GROUP_MEETING };
    const r = render(CalendarEventModal);
    expect(r.queryByTestId('event-attributes-fields')).toBeNull();
  });
});

describe('CalendarEventModal — group meeting mode', () => {
  beforeEach(() => {
    h.modalStore.modalProps = { mode: 'create', groupMeeting: GROUP_MEETING };
  });

  it("offers a time zone, the organiser's own by default", async () => {
    const r = render(CalendarEventModal);
    await tick();
    const shown = zoneTrigger(r).textContent;
    expect(shown).toContain(zoneName(getCurrentTimezone()));
    // The label says the offset, so "Berlin" and "Kolkata" are not just names.
    expect(shown).toMatch(/GMT/);
    // Plain text like any select: no chip, no remove button.
    expect(r.getByTestId('event-timezone').querySelector('.badge')).toBeNull();
  });

  it('announces the meeting in the channel by default', async () => {
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Elternabend');
    expect(r.getByTestId('meeting-announce-toggle').checked).toBe(true);
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.scheduleGroupMeeting.mock.calls[0][0].announce).toBe(true);
  });

  it('posts no announcement when the organiser switches it off', async () => {
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Still');
    await fireEvent.click(r.getByTestId('meeting-announce-toggle'));
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.scheduleGroupMeeting.mock.calls[0][0].announce).toBe(false);
  });

  it('finds UTC by name, alone', async () => {
    const r = render(CalendarEventModal);
    await tick();
    await pickZone(r, 'utc', 'UTC');
    expect(zoneTrigger(r).textContent.trim()).toBe('UTC');
  });

  it('schedules in the chosen time zone and prints the invitations in it', async () => {
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Elternabend');
    await pickZone(r, 'new york', 'America/New_York');
    expect(zoneTrigger(r).textContent).toContain('America/New York');
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    const { formData } = h.scheduleGroupMeeting.mock.calls[0][0];
    expect(formData.startTimezone).toBe('America/New_York');
    expect(formData.endTimezone).toBe('America/New_York');
    expect(h.sendMeetingInvites.mock.calls[0][0].timeZone).toBe('America/New_York');
  });

  it('titles the dialog with the channel, hides type/location, labels participants "Einladen"', () => {
    const r = render(CalendarEventModal);
    expect(r.getByText(m.meeting_modal_title({ channel: 'Arbeitszimmer' }))).toBeTruthy();
    expect(r.queryByText(m.event_modal_type_all_day())).toBeNull();
    expect(r.queryByTestId('location-input')).toBeNull();
    expect(r.getByTestId('participants-label').textContent).toBe(m.meeting_modal_invite_label());
    // Timed: the time inputs are there.
    expect(r.container.querySelector('#startTime')).toBeTruthy();
    const toggle = r.getByLabelText(m.meeting_modal_guests_label());
    expect(toggle.checked).toBe(false);
    expect(r.getByText(m.meeting_modal_submit())).toBeTruthy();
  });

  it('defaults the meeting to the local day', async () => {
    const day = new Date('2026-10-02T22:30:00Z');
    h.modalStore.modalProps = { ...h.modalStore.modalProps, selectedDate: day };
    const r = render(CalendarEventModal);
    await tick();
    expect(r.container.querySelector('#startDate').value).toBe(localIso(day));
    expect(r.container.querySelector('#endDate').value).toBe(localIso(day));
  });

  // Termi's "Als Call im Kanal planen": the channel's dialog opens filled in.
  it('takes a prefilled draft in meeting mode and still titles the dialog with the channel', async () => {
    const start = Math.floor(new Date(2026, 11, 2, 10, 30).getTime() / 1000);
    h.modalStore.modalProps = {
      mode: 'create',
      groupMeeting: GROUP_MEETING,
      prefillDraft: {
        kind: 31923,
        content: '',
        tags: [
          ['title', 'Edufeed-Call'],
          ['start', String(start)],
          ['end', String(start + 3600)]
        ]
      }
    };
    const r = render(CalendarEventModal);
    await tick();
    expect(r.getByText(m.meeting_modal_title({ channel: 'Arbeitszimmer' }))).toBeTruthy();
    expect(r.container.querySelector('#title').value).toBe('Edufeed-Call');
    expect(r.container.querySelector('#startTime').value).toBe('10:30');
    expect(r.container.querySelector('#endTime').value).toBe('11:30');
  });

  // Final review 3: no guest-link toggle on a relay without call passes.
  it('hides the guest toggle when the channel relay has no call passes', () => {
    h.modalStore.modalProps = {
      mode: 'create',
      groupMeeting: { ...GROUP_MEETING, passesSupported: false }
    };
    const r = render(CalendarEventModal);
    expect(r.queryByLabelText(m.meeting_modal_guests_label())).toBeNull();
  });

  // Issue d0ab04d0 (General channel): calls are off, but the organiser is an
  // admin who may switch them on — the toggle stays, its help says what it does.
  it('offers the guest toggle to an admin who can switch calls on, and says so', () => {
    h.modalStore.modalProps = {
      mode: 'create',
      groupMeeting: {
        ...GROUP_MEETING,
        passesSupported: false,
        callsEnabled: false,
        canEnableCalls: true
      }
    };
    const r = render(CalendarEventModal);
    expect(r.getByLabelText(m.meeting_modal_guests_label())).toBeTruthy();
    expect(r.getByText(m.meeting_modal_guests_help_enables_calls())).toBeTruthy();
    expect(r.queryByText(m.meeting_modal_guests_help())).toBeNull();
  });

  it('tells a member why guest links are unavailable while the channel has no calls', () => {
    h.modalStore.modalProps = {
      mode: 'create',
      groupMeeting: {
        ...GROUP_MEETING,
        passesSupported: false,
        callsEnabled: false,
        canEnableCalls: false
      }
    };
    const r = render(CalendarEventModal);
    expect(r.queryByLabelText(m.meeting_modal_guests_label())).toBeNull();
    expect(r.getByText(m.meeting_modal_guests_calls_off())).toBeTruthy();
  });

  // QA round 3 C5/K1: the generic calendar wording ("Veranstaltungstitel",
  // reference links — whose nowrap label also scrolled the dialog sideways).
  it('uses meeting wording and drops the reference links', () => {
    const r = render(CalendarEventModal);
    expect(r.getByText(m.meeting_modal_title_label())).toBeTruthy();
    expect(r.queryByText(m.event_modal_event_title())).toBeNull();
    expect(r.container.querySelector('#title').placeholder).toBe(
      m.meeting_modal_title_placeholder()
    );
    expect(r.container.querySelector('#summary').placeholder).toBe(
      m.meeting_modal_description_placeholder()
    );
    expect(r.queryByTestId('editable-list')).toBeNull();
    expect(r.getByTestId('participants-help').textContent).toBe(m.meeting_modal_invite_help());
  });

  // QA round 3 C1: opened at 14:58 it pre-filled 09:00–10:00, already past.
  it('pre-fills the next full half hour, one hour long', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 2, 14, 58));
    try {
      const r = render(CalendarEventModal);
      await tick();
      expect(r.container.querySelector('#startDate').value).toBe('2026-10-02');
      expect(r.container.querySelector('#startTime').value).toBe('15:00');
      expect(r.container.querySelector('#endTime').value).toBe('16:00');
    } finally {
      vi.useRealTimers();
    }
  });

  // A guest link is the organiser's self-encrypted pass code: without NIP-44
  // it cannot be made, so the toggle says why instead of failing on submit.
  it('disables the guest toggle with a hint when the signer lacks NIP-44', async () => {
    const nip44 = h.user.signer.nip44;
    delete h.user.signer.nip44;
    try {
      const r = render(CalendarEventModal);
      await tick();
      const toggle = r.getByLabelText(m.meeting_modal_guests_label());
      expect(toggle.disabled).toBe(true);
      expect(r.getByText(m.meeting_modal_guests_no_nip44())).toBeTruthy();
      await setInput(r.container, '#title', 'Elternabend');
      await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
      await settle();
      expect(h.scheduleGroupMeeting.mock.calls[0][0].allowGuests).toBe(false);
    } finally {
      h.user.signer.nip44 = nip44;
    }
  });

  // issue wc9uqsc0: a public calendar entry, offered in open channels only
  it('offers "also in the public calendar" only for an open channel', () => {
    const closed = render(CalendarEventModal);
    expect(closed.queryByTestId('meeting-public-toggle')).toBeNull();
    closed.unmount();
    h.modalStore.modalProps = {
      mode: 'create',
      groupMeeting: { ...GROUP_MEETING, openChannel: true }
    };
    const open = render(CalendarEventModal);
    expect(open.getByTestId('meeting-public-toggle').checked).toBe(false);
  });

  it('with the option on, marks the meeting and publishes a public entry without communities', async () => {
    h.modalStore.modalProps = {
      mode: 'create',
      groupMeeting: { ...GROUP_MEETING, openChannel: true }
    };
    h.scheduleGroupMeeting.mockImplementation(async () => ({
      event: {
        id: 'meeting-id',
        tags: [
          ['d', 'meeting-1'],
          ['h', 'g'],
          ['listed', 'public']
        ]
      },
      start: 1_800_000_000,
      end: 1_800_003_600,
      guestUrl: null,
      guestStatus: 'off'
    }));
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Offene Sprechstunde');
    await fireEvent.click(r.getByTestId('meeting-public-toggle'));
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();

    expect(h.scheduleGroupMeeting.mock.calls[0][0].listed).toBe(true);
    // a new meeting has no entry to look for: no relay round trip
    expect(findPublicCopy).not.toHaveBeenCalled();
    expect(h.createEvent).toHaveBeenCalledTimes(1);
    const [form, communities, , options] = h.createEvent.mock.calls[0];
    expect(form.title).toBe('Offene Sprechstunde');
    expect(form.location).toBe(GROUP_MEETING.channelUrl);
    expect(communities).toEqual([]);
    expect(options).toEqual({ dTag: 'public-meeting-1', awaitPublish: true });
  });

  it('starts with the option off again after a listed meeting (the dialog is reused)', async () => {
    h.modalStore.modalProps = {
      mode: 'create',
      groupMeeting: { ...GROUP_MEETING, openChannel: true }
    };
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Offene Sprechstunde');
    await fireEvent.click(r.getByTestId('meeting-public-toggle'));
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    // the next "Termin planen" in an open channel, same dialog instance
    h.modalStore.activeModal = 'calendarEvent';
    h.modalStore.modalProps = {
      mode: 'create',
      groupMeeting: { ...GROUP_MEETING, openChannel: true }
    };
    await tick();
    expect(r.getByTestId('meeting-public-toggle').checked).toBe(false);
  });

  it('with the option off, publishes nothing publicly', async () => {
    h.modalStore.modalProps = {
      mode: 'create',
      groupMeeting: { ...GROUP_MEETING, openChannel: true }
    };
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Intern');
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.scheduleGroupMeeting.mock.calls[0][0].listed).toBe(false);
    expect(h.createEvent).not.toHaveBeenCalled();
    expect(findPublicCopy).not.toHaveBeenCalled();
  });

  it('schedules on the group relay, copies the guest link and sends invites', async () => {
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Elternabend');
    await fireEvent.click(r.getByTestId('stub-add-participants'));
    await fireEvent.click(r.getByLabelText(m.meeting_modal_guests_label()));
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();

    expect(h.createEvent).not.toHaveBeenCalled();
    expect(h.poolRelay).toHaveBeenCalledWith('wss://groups.example/');
    expect(h.scheduleGroupMeeting).toHaveBeenCalledTimes(1);
    const args = h.scheduleGroupMeeting.mock.calls[0][0];
    expect(args.relayConn).toEqual({ url: 'wss://groups.example/' });
    expect(args.groupMeeting).toEqual(GROUP_MEETING);
    expect(args.user).toBe(h.user);
    expect(args.allowGuests).toBe(true);
    expect(args.origin).toBe(window.location.origin);
    expect(args.formData.title).toBe('Elternabend');
    expect(args.formData.eventType).toBe('time');

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(GUEST_URL);
    expect(h.showToast).toHaveBeenCalledWith(m.meeting_scheduled_link_copied_toast(), 'success');
    expect(h.modalStore.closeModal).toHaveBeenCalled();
    expect(h.goto).not.toHaveBeenCalled();

    expect(h.sendMeetingInvites).toHaveBeenCalledWith({
      participants: [{ pubkey: MEMBER }, { pubkey: 'c'.repeat(64) }, { name: 'Erna' }],
      self: ME,
      memberPubkeys: [ME, MEMBER],
      guestUrl: GUEST_URL,
      title: 'Elternabend',
      start: 1_800_000_000,
      channelName: 'Arbeitszimmer',
      channelUrl: GROUP_MEETING.channelUrl,
      // Texts are printed in the meeting's zone: the organiser's by default.
      timeZone: getCurrentTimezone()
    });
  });

  it('toasts plain "Termin geplant" without guests and copies nothing', async () => {
    h.scheduleGroupMeeting.mockImplementation(async () => ({
      event: { id: 'meeting-id' },
      start: 1_800_000_000,
      end: 1_800_003_600,
      guestUrl: null,
      guestStatus: 'off'
    }));
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Elternabend');
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.scheduleGroupMeeting.mock.calls[0][0].allowGuests).toBe(false);
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(h.showToast).toHaveBeenCalledWith(m.meeting_scheduled_toast(), 'success');
  });

  it('warns up front when guests are on but the meeting is beyond the 60-day pass limit', async () => {
    const r = render(CalendarEventModal);
    await tick();
    await fireEvent.click(r.getByLabelText(m.meeting_modal_guests_label()));
    expect(r.queryByText(m.meeting_modal_guests_too_far())).toBeNull();
    const far = isoDaysFromNow(61);
    await setInput(r.container, '#startDate', far);
    await setInput(r.container, '#endDate', far);
    expect(r.getByText(m.meeting_modal_guests_too_far())).toBeTruthy();
  });

  it('tells the organiser the meeting was created without a guest link when too far', async () => {
    h.scheduleGroupMeeting.mockImplementation(async () => ({
      event: { id: 'meeting-id' },
      start: 1_800_000_000,
      end: 1_800_003_600,
      guestUrl: null,
      guestStatus: 'too_far'
    }));
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Elternabend');
    await fireEvent.click(r.getByLabelText(m.meeting_modal_guests_label()));
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.showToast).toHaveBeenCalledWith(m.meeting_scheduled_too_far_toast(), 'info');
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
  });

  it('summarises failed invitations in one toast', async () => {
    h.sendMeetingInvites.mockImplementation(async () => ({
      sent: 1,
      failed: ['c'.repeat(64)]
    }));
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Elternabend');
    await fireEvent.click(r.getByTestId('stub-add-participants'));
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.showToast).toHaveBeenCalledWith(
      m.meeting_invites_failed_toast({ count: 1 }),
      'warning'
    );
  });

  it('keeps the dialog open with an error when the relay rejects the meeting', async () => {
    h.scheduleGroupMeeting.mockRejectedValue(new Error('blocked: not a member'));
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Elternabend');
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.modalStore.closeModal).not.toHaveBeenCalled();
    expect(r.getByText(/blocked: not a member/)).toBeTruthy();
    expect(h.sendMeetingInvites).not.toHaveBeenCalled();
  });
});

// Moving the start time drags the end time along (14:30–15:30 moved to 16:00
// must not leave an end at 15:30), rolling the end date past midnight.
describe('CalendarEventModal — group meeting EDIT mode', () => {
  const START = 1_800_000_000;
  const rawMeeting = {
    id: 'meeting-old',
    kind: 31923,
    pubkey: ME,
    created_at: 1_700_000_000,
    content: 'Agenda folgt',
    tags: [
      ['d', 'meeting-abc'],
      ['h', 'g1'],
      ['title', 'Elternabend'],
      ['start', String(START)],
      ['end', String(START + 3600)],
      ['start_tzid', 'Europe/Berlin'],
      ['end_tzid', 'Europe/Berlin'],
      ['location', GROUP_MEETING.channelUrl],
      ['p', MEMBER],
      ['participant', 'Erna', '', '']
    ]
  };
  const existingEvent = {
    id: 'meeting-old',
    pubkey: ME,
    kind: 31923,
    title: 'Elternabend',
    summary: 'Agenda folgt',
    start: START,
    end: START + 3600,
    startTimezone: 'Europe/Berlin',
    endTimezone: 'Europe/Berlin',
    location: GROUP_MEETING.channelUrl,
    participants: [{ pubkey: MEMBER }, { name: 'Erna' }],
    hashtags: [],
    references: [],
    dTag: 'meeting-abc'
  };
  const guestPass = { id: 'old-pass', kind: 9025, pubkey: ME, tags: [['h', 'g1']] };
  const result = (overrides = {}) => ({
    event: { id: 'meeting-new', kind: 31923, tags: rawMeeting.tags },
    start: START + 86400,
    end: START + 86400 + 3600,
    previous: { start: START, end: START + 3600 },
    rescheduled: true,
    guestUrl: null,
    guestStatus: 'off',
    noticeStatus: 'sent',
    ...overrides
  });

  beforeEach(() => {
    h.modalStore.modalProps = {
      mode: 'edit',
      existingEvent,
      existingRawEvent: rawMeeting,
      groupMeeting: { ...GROUP_MEETING, guestPass }
    };
    h.updateGroupMeeting.mockImplementation(async () => result());
    h.notifyMeetingChange.mockImplementation(async () => ({ sent: 1, failed: [] }));
  });

  it('titles the dialog as an edit, pre-fills the meeting and pre-checks guests when a pass exists', async () => {
    const r = render(CalendarEventModal);
    await tick();
    expect(r.getByText(m.meeting_modal_title_edit({ channel: 'Arbeitszimmer' }))).toBeTruthy();
    expect(r.container.querySelector('#title').value).toBe('Elternabend');
    expect(r.container.querySelector('#summary').value).toBe('Agenda folgt');
    expect(r.queryByText(m.event_modal_type_all_day())).toBeNull();
    expect(r.queryByTestId('location-input')).toBeNull();
    expect(r.getByLabelText(m.meeting_modal_guests_label()).checked).toBe(true);
    expect(r.getByText(m.meeting_modal_update())).toBeTruthy();
  });

  it('leaves the guest toggle off when the meeting has no pass', async () => {
    h.modalStore.modalProps = { ...h.modalStore.modalProps, groupMeeting: GROUP_MEETING };
    const r = render(CalendarEventModal);
    await tick();
    expect(r.getByLabelText(m.meeting_modal_guests_label()).checked).toBe(false);
  });

  // Unlisting removes the public entry BEFORE the meeting loses its marker.
  describe('a listed meeting', () => {
    const listed = { ...rawMeeting, tags: [...rawMeeting.tags, ['listed', 'public']] };
    const copy = { id: 'copy', kind: 31923, tags: [['d', 'public-meeting-abc']] };
    beforeEach(() => {
      h.modalStore.modalProps = {
        mode: 'edit',
        existingEvent,
        existingRawEvent: listed,
        groupMeeting: { ...GROUP_MEETING, openChannel: true }
      };
      findPublicCopy.mockResolvedValue(copy);
      deletePublicCopy.mockResolvedValue({ success: true });
    });

    it('opens with the option on and updates the entry on save', async () => {
      const r = render(CalendarEventModal);
      await tick();
      expect(r.getByTestId('meeting-public-toggle').checked).toBe(true);
      await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
      await settle();
      expect(h.updateGroupMeeting.mock.calls[0][0].listed).toBe(true);
      expect(h.updateEvent).toHaveBeenCalledTimes(1);
      expect(h.updateEvent.mock.calls[0][1]).toBe(copy);
      expect(deletePublicCopy).not.toHaveBeenCalled();
    });

    it('switched off: removes the entry first, then saves the meeting without the marker', async () => {
      const order = [];
      deletePublicCopy.mockImplementation(async () => (order.push('delete'), { success: true }));
      h.updateGroupMeeting.mockImplementation(async () => (order.push('save'), result()));
      const r = render(CalendarEventModal);
      await tick();
      await fireEvent.click(r.getByTestId('meeting-public-toggle'));
      await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
      await settle();
      expect(order).toEqual(['delete', 'save']);
      expect(h.updateGroupMeeting.mock.calls[0][0].listed).toBe(false);
    });

    it('switched off but the entry cannot be removed: nothing is saved and the dialog says so', async () => {
      deletePublicCopy.mockResolvedValue({ success: false, error: 'relay said no' });
      const r = render(CalendarEventModal);
      await tick();
      await fireEvent.click(r.getByTestId('meeting-public-toggle'));
      await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
      await settle();
      expect(h.updateGroupMeeting).not.toHaveBeenCalled();
      expect(r.getByText(m.meeting_public_unlist_failed())).toBeTruthy();
    });
  });

  it('saves through updateGroupMeeting on the group relay — never the calendar edit path', async () => {
    const r = render(CalendarEventModal);
    await tick();
    await setInput(r.container, '#title', 'Elternabend (neu)');
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();

    expect(h.updateEvent).not.toHaveBeenCalled();
    expect(h.createEvent).not.toHaveBeenCalled();
    expect(h.scheduleGroupMeeting).not.toHaveBeenCalled();
    expect(h.updateGroupMeeting).toHaveBeenCalledTimes(1);
    const args = h.updateGroupMeeting.mock.calls[0][0];
    expect(args.relayConn).toEqual({ url: 'wss://groups.example/' });
    expect(args.existing).toBe(rawMeeting);
    expect(args.guestPass).toBe(guestPass);
    expect(args.user).toBe(h.user);
    expect(args.allowGuests).toBe(true);
    expect(args.formData.title).toBe('Elternabend (neu)');
    expect(args.formData.eventType).toBe('time');
    expect(h.modalStore.closeModal).toHaveBeenCalled();
    expect(h.goto).not.toHaveBeenCalled();
    expect(h.showToast).toHaveBeenCalledWith(m.meeting_updated_toast(), 'success');

    expect(h.notifyMeetingChange).toHaveBeenCalledWith({
      participants: [{ pubkey: MEMBER }, { name: 'Erna' }],
      previousParticipants: [MEMBER],
      self: ME,
      memberPubkeys: [ME, MEMBER],
      guestUrl: null,
      title: 'Elternabend (neu)',
      start: START + 86400,
      previousStart: START,
      rescheduled: true,
      channelName: 'Arbeitszimmer',
      channelUrl: GROUP_MEETING.channelUrl,
      // Texts are printed in the meeting's zone (the fixture's start_tzid).
      timeZone: 'Europe/Berlin'
    });
  });

  it('passes guests=false when the organiser switches the link off', async () => {
    h.updateGroupMeeting.mockImplementation(async () => result({ guestStatus: 'revoked' }));
    const r = render(CalendarEventModal);
    await tick();
    await fireEvent.click(r.getByLabelText(m.meeting_modal_guests_label()));
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.updateGroupMeeting.mock.calls[0][0].allowGuests).toBe(false);
    expect(h.showToast).toHaveBeenCalledWith(m.meeting_updated_link_revoked_toast(), 'success');
  });

  it('tells the organiser the shared link keeps working after a reschedule', async () => {
    h.updateGroupMeeting.mockImplementation(async () =>
      result({ guestStatus: 'renewed', guestUrl: GUEST_URL })
    );
    const r = render(CalendarEventModal);
    await tick();
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(h.showToast).toHaveBeenCalledWith(m.meeting_updated_link_kept_toast(), 'success');
  });

  it('copies a NEW link and warns about a failed channel notice', async () => {
    h.updateGroupMeeting.mockImplementation(async () =>
      result({ guestStatus: 'created', guestUrl: GUEST_URL, noticeStatus: 'failed' })
    );
    const r = render(CalendarEventModal);
    await tick();
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(GUEST_URL);
    expect(h.showToast).toHaveBeenCalledWith(m.meeting_updated_link_copied_toast(), 'success');
    expect(h.showToast).toHaveBeenCalledWith(m.meeting_notice_failed_toast(), 'warning');
  });

  it('keeps the dialog open with an error when the relay rejects the edit', async () => {
    h.updateGroupMeeting.mockRejectedValueOnce(new Error('blocked: not a member'));
    const r = render(CalendarEventModal);
    await tick();
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.modalStore.closeModal).not.toHaveBeenCalled();
    expect(r.getByText('blocked: not a member')).toBeTruthy();
    expect(h.notifyMeetingChange).not.toHaveBeenCalled();
  });

  // Defense in depth: a channel meeting opened in plain edit mode (no
  // groupMeeting context) must never reach calendarActions.updateEvent —
  // that would fan the private meeting out to the outbox/calendar relays.
  it('refuses to save a channel meeting through the generic calendar edit path', async () => {
    h.modalStore.modalProps = { mode: 'edit', existingEvent, existingRawEvent: rawMeeting };
    const r = render(CalendarEventModal);
    await tick();
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.updateEvent).not.toHaveBeenCalled();
    expect(h.updateGroupMeeting).not.toHaveBeenCalled();
    expect(h.modalStore.closeModal).not.toHaveBeenCalled();
    expect(r.getByText(m.meeting_modal_update_failed())).toBeTruthy();
  });
});

describe('CalendarEventModal — end time follows the start time', () => {
  beforeEach(() => {
    h.modalStore.modalProps = { mode: 'create', groupMeeting: GROUP_MEETING };
    vi.useFakeTimers({ toFake: ['Date'] });
    // Pre-fills 15:00–16:00 on 2026-10-02.
    vi.setSystemTime(new Date(2026, 9, 2, 14, 58));
  });

  const value = (r, sel) => r.container.querySelector(sel).value;

  it('keeps the duration while the end time is untouched', async () => {
    try {
      const r = render(CalendarEventModal);
      await tick();
      await setInput(r.container, '#startTime', '16:30');
      await tick();
      expect(value(r, '#endTime')).toBe('17:30');
      expect(value(r, '#endDate')).toBe('2026-10-02');
    } finally {
      vi.useRealTimers();
    }
  });

  it('rolls the end date past midnight', async () => {
    try {
      const r = render(CalendarEventModal);
      await tick();
      await setInput(r.container, '#startTime', '23:30');
      await tick();
      expect(value(r, '#endTime')).toBe('00:30');
      expect(value(r, '#endDate')).toBe('2026-10-03');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a user-chosen end time until the start reaches it', async () => {
    try {
      const r = render(CalendarEventModal);
      await tick();
      await setInput(r.container, '#endTime', '18:00');
      await setInput(r.container, '#startTime', '17:00');
      await tick();
      expect(value(r, '#endTime')).toBe('18:00');
      // Pushed by the duration the user gave it (15:00–18:00).
      await setInput(r.container, '#startTime', '18:30');
      await tick();
      expect(value(r, '#endTime')).toBe('21:30');
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats an edited event's stored end as chosen", async () => {
    vi.useRealTimers();
    const start = Math.floor(new Date(2026, 9, 7, 14, 30).getTime() / 1000);
    h.modalStore.modalProps = {
      mode: 'edit',
      existingEvent: {
        id: 'ev1',
        kind: 31923,
        pubkey: ME,
        title: 'Treffen',
        start,
        end: start + 3600,
        participants: [],
        references: []
      },
      existingRawEvent: { id: 'ev1', kind: 31923, pubkey: ME, tags: [['d', 'x']] }
    };
    const r = render(CalendarEventModal);
    await tick();
    expect(value(r, '#endTime')).toBe('15:30');
    await setInput(r.container, '#startTime', '15:00');
    await tick();
    expect(value(r, '#endTime')).toBe('15:30');
    // Pushed by the duration the user gave it (14:30–15:30).
    await setInput(r.container, '#startTime', '16:00');
    await tick();
    expect(value(r, '#endTime')).toBe('17:00');
  });

  it('measures the push from a settled start, not from values passed while typing', async () => {
    try {
      const r = render(CalendarEventModal);
      await tick();
      await setInput(r.container, '#endTime', '18:00'); // 15:00–18:00
      // Typing "19:00" binds 01:00 after the first keystroke.
      for (const typed of ['01:00', '19:00']) {
        await setInput(r.container, '#startTime', typed);
      }
      await tick();
      expect(value(r, '#endTime')).toBe('22:00');
      expect(value(r, '#endDate')).toBe('2026-10-02');
    } finally {
      vi.useRealTimers();
    }
  });
});

// "Als Termin übernehmen": a calendar form response opens the modal prefilled
// from its composed draft — create semantics (fresh d-tag via createEvent),
// published through the normal path.
describe('CalendarEventModal — prefilled from a form response draft', () => {
  const LEVEL_C = 'https://w3id.org/kim/educationalLevel/level_C';

  it('fills an all-day draft, showing the inclusive last day, and creates a new event', async () => {
    h.modalStore.modalProps = {
      mode: 'create',
      communityPubkey: 'comm',
      prefillDraft: {
        kind: 31922,
        content: 'Zwei Tage Barcamp',
        tags: [
          ['title', 'OER-Camp'],
          ['start', '2026-12-03'],
          ['end', '2026-12-05'],
          ['location', 'Bibliothek'],
          ['t', 'oer'],
          ['participant', 'Jane Doe', '', 'speaker'],
          ['registrationRequired', 'true'],
          ['eventAttendanceMode', 'https://schema.org/OfflineEventAttendanceMode'],
          ['educationalLevel:id', LEVEL_C],
          ['educationalLevel:prefLabel:de', 'Fortbildung'],
          ['educationalLevel:type', 'Concept']
        ]
      }
    };
    const r = render(CalendarEventModal);
    await tick();
    expect(r.getByText(m.event_modal_title_create())).toBeTruthy();
    expect(r.container.querySelector('#title').value).toBe('OER-Camp');
    expect(r.container.querySelector('#summary').value).toBe('Zwei Tage Barcamp');
    expect(r.container.querySelector('#startDate').value).toBe('2026-12-03');
    expect(r.container.querySelector('#endDate').value).toBe('2026-12-04');
    expect(r.container.querySelector('#event-attr-registration').value).toBe('true');
    expect(r.container.querySelector('#event-attr-mode').value).toBe('offline');

    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.updateEvent).not.toHaveBeenCalled();
    expect(h.createEvent).toHaveBeenCalledTimes(1);
    const [form, communities] = h.createEvent.mock.calls[0];
    expect(communities).toEqual(['comm']);
    expect(form).toMatchObject({
      title: 'OER-Camp',
      summary: 'Zwei Tage Barcamp',
      isAllDay: true,
      eventType: 'date',
      startDate: '2026-12-03',
      endDate: '2026-12-04',
      location: 'Bibliothek',
      hashtags: ['oer'],
      participants: [{ name: 'Jane Doe', role: 'speaker' }],
      attributes: {
        registrationRequired: true,
        attendanceMode: 'offline',
        educationalLevels: [{ id: LEVEL_C, labels: { de: 'Fortbildung' } }]
      }
    });
  });

  it('fills a timed draft with its local start and end', async () => {
    const start = Math.floor(new Date(2026, 10, 20, 14, 0).getTime() / 1000);
    h.modalStore.modalProps = {
      mode: 'create',
      prefillDraft: {
        kind: 31923,
        content: '',
        tags: [
          ['title', 'OER-Werkstatt'],
          ['start', String(start)],
          ['end', String(start + 7200)],
          ['start_tzid', 'Europe/Berlin'],
          ['end_tzid', 'Europe/Berlin']
        ]
      }
    };
    const r = render(CalendarEventModal);
    await tick();
    expect(r.container.querySelector('#startDate').value).toBe('2026-11-20');
    expect(r.container.querySelector('#startTime').value).toBe('14:00');
    expect(r.container.querySelector('#endTime').value).toBe('16:00');
    await fireEvent.submit(r.container.querySelector('form:not(.modal-backdrop)'));
    await settle();
    expect(h.createEvent.mock.calls[0][0]).toMatchObject({
      eventType: 'time',
      isAllDay: false,
      startTimezone: 'Europe/Berlin',
      endTimezone: 'Europe/Berlin'
    });
  });
});
