/** @vitest-environment node */
import { describe, it, expect, vi } from 'vitest';
import {
  detectTask,
  wantsPlanner,
  routeQuestion,
  searchContent
} from '$lib/components/assistant/termi-router.js';

const termi = vi.hoisted(() => ({ embed: true }));
vi.mock('$lib/stores/config.svelte.js', () => ({ runtimeConfig: { termi } }));

/** @param {any} answer matches, or an HTTP status */
const fetchWith = (answer) =>
  /** @type {any} */ (
    vi.fn(async () =>
      typeof answer === 'number'
        ? new Response('', { status: answer })
        : new Response(JSON.stringify({ matches: answer }))
    )
  );

describe('routeQuestion guesses', () => {
  it('keyword path: only strong matches near the best one', async () => {
    const { decision, guesses, strongGuesses } = await routeQuestion('hab ich neue nachrichten?', {
      locale: 'de',
      fetch: fetchWith(503),
      ctx: { loggedIn: true }
    });
    expect(decision.kind).toBe('none');
    // create.* share one token (0.33): no guess.
    expect(guesses).toEqual(['inbox']);
    // A 0.67 partial phrase: fine for an empty answer, never above real cards.
    expect(strongGuesses).toEqual([]);
  });

  it('keyword path: a 0.5 partial (q4) guesses for an empty answer only', async () => {
    const { guesses, strongGuesses } = await routeQuestion(
      'ich suche nach Unterrichtsentwürfen zum Thema Nachhaltigkeit',
      { locale: 'de', fetch: fetchWith(503), ctx: { loggedIn: true } }
    );
    expect(guesses.length).toBeGreaterThan(0);
    expect(strongGuesses).toEqual([]);
  });

  it('embed path: only matches at or above the embed MAYBE threshold', async () => {
    const { guesses, strongGuesses } = await routeQuestion('x', {
      locale: 'de',
      fetch: fetchWith([
        { skill: 'home', score: 0.2 },
        { skill: 'inbox', score: 0.75 }
      ]),
      ctx: { loggedIn: true }
    });
    expect(guesses).toEqual(['inbox']);
    expect(strongGuesses).toEqual(['inbox']);
  });

  it('embed off: no router request, straight to keyword mode', async () => {
    termi.embed = false;
    const fetch = fetchWith([{ skill: 'home', score: 0.99 }]);
    const { guesses } = await routeQuestion('hab ich neue nachrichten?', {
      locale: 'de',
      fetch,
      ctx: { loggedIn: true }
    });
    termi.embed = true;
    expect(fetch).not.toHaveBeenCalled();
    expect(guesses).toEqual(['inbox']);
  });

  it('skills the user cannot use are no guess', async () => {
    const { guesses } = await routeQuestion('x', {
      locale: 'de',
      fetch: fetchWith([{ skill: 'inbox', score: 0.75 }]),
      ctx: { loggedIn: false }
    });
    expect(guesses).toEqual([]);
  });
});

describe('searchContent', () => {
  it('a failed request reports the search as unavailable (retry line), not "nothing found"', async () => {
    for (const fetch of [
      fetchWith(429),
      fetchWith(502),
      /** @type {any} */ (vi.fn(async () => Promise.reject(new Error('timeout'))))
    ]) {
      expect(await searchContent('x', { locale: 'de', fetch })).toEqual({
        items: [],
        sourcesUnavailable: ['search']
      });
    }
  });
});

describe('detectTask', () => {
  it.each([
    'ich möchte eine Unterrichtsreihe zu Brüchen planen',
    'Hilf mir bei der STUNDENPLANUNG',
    'kannst du mit mir   unterricht planen?',
    'Can you draft a lesson plan on photosynthesis?',
    'help me plan a unit on fractions',
    // one typo or a plural in a long keyword still counts (a real session, 2026-11-11)
    'ich möchte eine unterichtsreihe zum thema nachhaltigkeit im kontext von religionsunterricht planen',
    'Unterrichtsreihen zu Brüchen',
    'ein Unterrichtsentwrf zur Photosynthese'
  ])('lesson: %s', (text) => {
    expect(detectTask(text)).toBe('lesson');
  });

  it.each([
    'ich suche Material zu Brüchen',
    'Wann ist die nächste Fortbildung?',
    'plan my week',
    'Veranstaltungsreihe planen',
    'Unterrichtsmaterial zu Brüchen',
    'ich unterrichte Religion in Klasse 4'
  ])('ask: %s', (text) => {
    expect(detectTask(text)).toBe('ask');
  });
});

// In a running general chat only a request to plan switches to the planner; a mention does not.
describe('wantsPlanner', () => {
  it.each([
    'bitte tu das, lass uns die Reihe planen',
    'Kannst du mir eine Unterrichtsreihe zu den Gleichnissen für Klasse 6 erstellen?',
    'Dann entwickle bitte eine Unterrichtseinheit dazu',
    'ok, ich möchte eine Unterichtsreihe zu Brüchen',
    'Arbeite mir daraus einen Unterrichtsentwurf aus',
    'Plan a lesson series on fractions for grade 4',
    "let's plan a unit on this"
  ])('switches: %s', (text) => {
    expect(wantsPlanner(text)).toBe(true);
  });

  it.each([
    'Finde Material für meine Unterrichtsreihe zu Brüchen',
    'Ich möchte Material für meine Unterrichtsreihe',
    'Gibt es einen fertigen Unterrichtsentwurf zum Klimawandel?',
    'Was ist der Unterschied zwischen Unterrichtsreihe und Unterrichtseinheit?',
    'Mach die Unterrichtseinheit bitte kürzer',
    'Danke, die Unterrichtsreihe passt so',
    'What is a lesson plan?',
    'Are there lesson plans on photosynthesis?',
    'Welche Veranstaltungen gibt es nächste Woche?'
  ])('stays in the chat: %s', (text) => {
    expect(wantsPlanner(text)).toBe(false);
  });
});
