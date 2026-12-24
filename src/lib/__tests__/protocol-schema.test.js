/** @vitest-environment node */
/**
 * The tags the app writes, checked against the registry-of-kinds schema
 * (snapshot src/lib/protocol/registry-schema.json). Each case runs one of
 * the app's tag builders with realistic input; the event it produces must
 * validate. Builders inside publish functions (reactions, comments, the
 * repost in community-repost.test.js) are checked where they are tested.
 *
 * KNOWN_REGISTRY_BUGS lists the places where the schema demands what the
 * NIP does not (docs/protocol/upstream-issues.md). Such errors are ignored,
 * and the test fails once one no longer occurs: then upstream fixed it, and
 * the entry (and the one in upstream-issues.md) goes.
 *
 * Adding a builder: add a case. A real error means the builder writes a tag
 * the spec does not allow: fix the builder, or record the deviation in
 * docs/protocol/deviations.md and allow it here with a reason.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { validateAgainstRegistry } from '$lib/protocol/registry-validator.js';
import registrySchema from '$lib/protocol/registry-schema.json';
import { buildCalendarEventTags, convertFormDataToEvent } from '$lib/helpers/calendar.js';
import { buildIssueTemplate } from '$lib/helpers/issue-report.js';
import { buildPublicationTags } from '$lib/helpers/publication/publicationTags.js';
import { buildBookmarkTags } from '$lib/helpers/bookmark.js';
import { buildLicenseTemplate } from '$lib/helpers/image-license.js';
import { buildDmRelayListEvent } from '$lib/helpers/dm.js';
import { buildMeetingTags } from '$lib/groups/meetings.js';
import {
  buildGroupMessageTemplate,
  buildPollTemplate,
  buildJoinRequestTemplate,
  buildLeaveRequestTemplate,
  buildGroupsListTemplate
} from '$lib/groups/groups.js';
import {
  buildCreateGroupTemplate,
  buildPutUserTemplate,
  buildRemoveUserTemplate,
  buildDeleteGroupTemplate,
  buildDeleteEventTemplate
} from '$lib/groups/group-management.js';

const PK = 'c'.repeat(64);
const ID = 'd'.repeat(64);
const COMMUNITY = 'e'.repeat(64);

/**
 * Schema requirements that contradict the NIP (see upstream-issues.md).
 * @type {{ kind: number, error: RegExp, why: string }[]}
 */
const KNOWN_REGISTRY_BUGS = [
  { kind: 31922, error: /^missing tags: location$/, why: 'NIP-52: location is optional' },
  { kind: 31923, error: /^missing tags: location$/, why: 'NIP-52: location is optional' }
];

/** Bugs seen, so the test notices when upstream fixed one. */
const seen = new Set();

/** Deviations we chose (docs/protocol/deviations.md), by error pattern. */
const KNOWN_DEVIATIONS = [
  { error: /^tag\[\d+\] t\[1\]: lowercase:/, why: 't tags keep the typed spelling (NIP-24)' }
];

/** @param {{ kind: number, content?: string, tags: string[][] }} event */
function expectRegistryValid(event) {
  const errors = validateAgainstRegistry(event, /** @type {any} */ (registrySchema)).filter(
    (error) => {
      const bug = KNOWN_REGISTRY_BUGS.find((b) => b.kind === event.kind && b.error.test(error));
      if (bug) {
        seen.add(bug);
        return false;
      }
      return !KNOWN_DEVIATIONS.some((d) => d.error.test(error));
    }
  );
  expect(errors, `kind ${event.kind}`).toEqual([]);
}

const calendarForm = {
  title: 'Fortbildung Medienbildung',
  summary: 'Ein Nachmittag zu KI im Unterricht',
  image: 'https://blossom.edufeed.org/' + 'a'.repeat(64) + '.png',
  startDate: '2026-12-28',
  startTime: '14:00',
  endDate: '2026-12-29',
  endTime: '16:00',
  startTimezone: 'Europe/Berlin',
  endTimezone: 'Europe/Berlin',
  location: '',
  hashtags: ['Medienbildung', 'ki'],
  references: ['https://example.org/anmeldung'],
  participants: [
    { pubkey: PK, role: 'speaker' },
    { name: 'Anna Beispiel', role: 'organizer' }
  ],
  registrationRequired: 'true',
  price: { amount: '0', currency: 'EUR' },
  eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode'
};

describe('tags the app writes fit the registry-of-kinds schema', () => {
  it('31923 time-based calendar event, two communities, no location', () => {
    const form = /** @type {any} */ ({ ...calendarForm, isAllDay: false, eventType: 'time' });
    const eventData = convertFormDataToEvent(form, COMMUNITY);
    expectRegistryValid({
      kind: 31923,
      content: eventData.summary ?? '',
      tags: buildCalendarEventTags(form, eventData, 'event-1', [COMMUNITY, 'f'.repeat(64)])
    });
    expect(eventData.kind).toBe(31923);
  });

  it('31922 date-based calendar event, no location', () => {
    const form = /** @type {any} */ ({
      ...calendarForm,
      isAllDay: true,
      eventType: 'date'
    });
    const eventData = convertFormDataToEvent(form, '');
    expect(eventData.kind).toBe(31922);
    expectRegistryValid({
      kind: 31922,
      content: '',
      tags: buildCalendarEventTags(form, eventData, 'event-2')
    });
  });

  it('31923 group channel meeting', () => {
    const form = /** @type {any} */ ({ ...calendarForm, isAllDay: false, eventType: 'time' });
    expectRegistryValid({
      kind: 31923,
      content: '',
      tags: buildMeetingTags(form, {
        groupId: 'g1',
        dTag: 'm1',
        channelUrl: 'https://edufeed.org/c/x',
        listed: true
      })
    });
  });

  it('1621 issue report', () => {
    expectRegistryValid(
      buildIssueTemplate({
        subject: 'Kalender lädt nicht',
        description: 'Schritte …',
        type: 'bug',
        context: {
          route: '/calendar',
          origin: 'https://edufeed.org',
          appName: 'Edufeed',
          version: '0.20.3',
          userAgent: 'TestUA/1.0',
          errorMessage: '',
          errorStack: ''
        }
      })
    );
  });

  it('30040 publication (academic and lesson series)', () => {
    const base = {
      title: 'Lernen mit KI',
      creators: [{ name: 'Anna Beispiel', pubkey: PK }],
      keywords: ['KI', 'schule'],
      subjects: [{ id: 'https://w3id.org/kim/hochschulfaechersystematik/n4', label: 'Pädagogik' }],
      abstract: 'Kurzfassung',
      doi: '10.1234/abc',
      url: 'https://example.org/artikel.pdf',
      datePublished: '2026-11-01',
      inLanguage: 'de',
      license: 'https://creativecommons.org/licenses/by/4.0/',
      image: 'https://example.org/cover.png'
    };
    expectRegistryValid({
      kind: 30040,
      content: '',
      tags: buildPublicationTags(/** @type {any} */ (base), 'pub-1')
    });
    expectRegistryValid({
      kind: 30040,
      content: '',
      tags: buildPublicationTags(
        /** @type {any} */ ({
          ...base,
          type: 'lesson-series',
          parts: [
            `30023:${PK}:teil-1`,
            { address: `30023:${PK}:teil-2`, relay: 'wss://relay.edufeed.org/' }
          ]
        }),
        'series-1'
      )
    });
  });

  it('39701 web bookmark', () => {
    expectRegistryValid({
      kind: 39701,
      content: 'Gute Sammlung',
      tags: buildBookmarkTags(
        'https://example.org/material#page=3',
        'Material',
        [COMMUNITY],
        undefined,
        ['oer']
      )
    });
  });

  it('1063 image license attestation', () => {
    expectRegistryValid(
      buildLicenseTemplate({
        hash: 'a'.repeat(64),
        url: 'https://blossom.edufeed.org/' + 'a'.repeat(64) + '.jpg',
        mime: 'image/jpeg',
        license: 'https://creativecommons.org/licenses/by/4.0/',
        credit: 'Jane Doe',
        title: 'Sonnenaufgang',
        source: 'https://example.org',
        size: 263833,
        dim: '1200x800',
        alt: 'Sonne über dem Meer',
        keywords: ['natur'],
        aiTraining: 'disallowed'
      })
    );
  });

  it('10050 DM relay list', () => {
    expectRegistryValid(buildDmRelayListEvent(PK, ['wss://dm.edufeed.org']));
  });

  it('NIP-29 group events', () => {
    const relay = 'wss://groups.edufeed.org/';
    for (const template of [
      buildGroupMessageTemplate('beechat', 'Hallo Gruppe'),
      buildPollTemplate(
        'beechat',
        'Pizza?',
        [
          { id: 'a', label: 'Ja' },
          { id: 'b', label: 'Nein' }
        ],
        {
          pollType: 'singlechoice',
          endsAt: 1798000000,
          relayUrl: relay
        }
      ),
      buildJoinRequestTemplate('beechat', 'invite-code'),
      buildLeaveRequestTemplate('beechat'),
      buildCreateGroupTemplate('beechat', { name: 'Lerngruppe', isPublic: false, isOpen: false }),
      buildPutUserTemplate('beechat', PK, ['moderator']),
      buildRemoveUserTemplate('beechat', PK),
      buildDeleteGroupTemplate('beechat'),
      buildDeleteEventTemplate('beechat', [ID]),
      buildGroupsListTemplate(null, { add: { id: 'beechat', relay } })
    ]) {
      expectRegistryValid(/** @type {any} */ (template));
    }
  });
});

afterAll(() => {
  const fixed = KNOWN_REGISTRY_BUGS.filter((bug) => !seen.has(bug));
  // A known bug that no case hits any more: fixed upstream, or no longer
  // exercised. Remove the entry (and the one in upstream-issues.md).
  expect(fixed.map((b) => `${b.kind}: ${b.why}`)).toEqual([]);
});
