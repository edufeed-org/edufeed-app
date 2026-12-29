// Label and icon of a host content section, for the sidebar rows and the
// phone tabs. The icons are the ones a community's forum, articles and
// calendar sections have.
import { ForumIcon, ScrollTextIcon, CalendarIcon } from '$lib/components/icons';
import * as m from '$lib/paraglide/messages';

export const HOST_SECTION_LABELS = {
  threads: m.host_content_threads,
  articles: m.host_content_articles,
  calendar: m.host_content_calendar
};

/** @type {Record<import('./host-content.js').HostSection, any>} */
export const HOST_SECTION_ICONS = {
  threads: ForumIcon,
  articles: ScrollTextIcon,
  calendar: CalendarIcon
};
