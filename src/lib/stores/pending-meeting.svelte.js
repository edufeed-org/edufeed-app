/**
 * A meeting draft Termi prepared (`propose_event`) that still needs its channel: set by
 * "Als Call im Kanal planen", offered by every channel the person may write in, cleared when
 * she plans or discards it. Page-session state only.
 */
export const pendingMeeting = $state({
  draft: /** @type {import('$lib/helpers/forms/calendar-output.js').CalendarDraft | null} */ (null),
  title: ''
});

export function clearPendingMeeting() {
  pendingMeeting.draft = null;
  pendingMeeting.title = '';
}
