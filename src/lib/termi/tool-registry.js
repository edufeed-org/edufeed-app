/**
 * The Termi tool registry: one entry per tool any `TERMI_TASKS` task builds
 * (a drift test keeps the key sets equal per task; `optional` entries may be
 * absent, e.g. the MEM tools with `MEM_MCP_URL=none`). Isomorphic — the server, the chat
 * window, the history codec and the eval script all read it, so: plain ESM,
 * no `$lib/server`, Svelte or Paraglide imports.
 *
 * Per tool: `kind` (knowledge = `{ items, sourcesUnavailable }` output shown as
 * cards; action = anything else), `persist(output)` (what history keeps),
 * `promptHint` (its routing sentence in the prompt of every task that lists it), for tools whose
 * items may lack a `type`, `defaultItemType`, for knowledge tools whose output is not
 * `{ items }` `toItems(output)` (their cards; see `itemsOf`), and for action tools
 * `toActions(output, ctx)` (the buttons under the answer) or `toOptions(output)`
 * (an option card the user picks from).
 */

/** @typedef {import('./items.d.js').SlimItem} SlimItem */
/**
 * What `toActions` needs from the app — passed in, so this file stays free of
 * Svelte, Paraglide and the router (`skillById`/`skillAction` live in termi-router.js).
 * @typedef {{ label: string, href?: string, target?: string, rel?: string, run?: () => void }} ToolAction
 * @typedef {{
 *   npub: string | null,
 *   runCreate: (action: any) => void,
 *   runHelp: (skill: any) => void,
 *   skillById: (id: string) => any,
 *   skillAction: (skill: any, ctx: { npub: string | null, runCreate: (action: any) => void, runHelp: (skill: any) => void }) => ToolAction | null,
 *   openSheetLabel?: string,
 *   createEventLabel?: string,
 *   planCallLabel?: string,
 *   openEvent?: (event: ProposedEvent) => void,
 *   planCall?: (event: ProposedEvent) => void
 * }} ToolActionCtx
 * @typedef {{ title: string, start: string, end?: string, location?: string, description?: string, community?: string }} ProposedEvent
 * @typedef {{ question: string, options: { id: string, label: string, hint?: string }[], multi: boolean }} OptionsCard
 * @typedef {{ kind: 'knowledge'|'action', persist: (output: any) => object|null,
 *   promptHint: string, defaultItemType?: string, optional?: boolean,
 *   toItems?: (output: any) => import('./items.d.js').Item[],
 *   toActions?: (output: any, ctx: ToolActionCtx) => ToolAction[],
 *   toOptions?: (output: any) => OptionsCard | null }} ToolEntry
 */
import { sanitizeLessonPatch } from './lesson-state.js';

/** @param {Record<string, unknown>} o */
export const compact = (o) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** `/path` or http(s) only — restored content never went through the server's safeUrl. @param {unknown} u */
const safeHref = (u) =>
  typeof u === 'string' && ((u.startsWith('/') && !u.startsWith('//')) || /^https?:\/\//i.test(u))
    ? u
    : undefined;
/** @param {unknown} v */
const str = (v) => (typeof v === 'string' && v ? v : undefined);
/** @param {unknown} u */
const httpUrl = (u) => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u : undefined);
/** @param {unknown} v @returns {string[]} */
export const strings = (v) => (Array.isArray(v) ? v.filter((s) => typeof s === 'string') : []);

/** Item (server shape, `date`) or SlimItem (`start`) → SlimItem. @param {any} it @returns {SlimItem} */
export function slimItem(it) {
  return /** @type {SlimItem} */ (
    compact({
      type: String(it?.type ?? ''),
      id: String(it?.id ?? ''),
      title: String(it?.title ?? ''),
      href: safeHref(it?.href),
      pubkey: typeof it?.pubkey === 'string' ? it.pubkey : undefined,
      picture: safeHref(it?.picture),
      start: typeof (it?.start ?? it?.date) === 'string' ? (it.start ?? it.date) : undefined,
      end: typeof it?.end === 'string' ? it.end : undefined,
      location: typeof it?.location === 'string' ? it.location : undefined,
      // attribution, for a restored document's sources section
      creator: str(it?.creator),
      publisher: str(it?.publisher),
      license: str(it?.license),
      licenseUrl: httpUrl(it?.licenseUrl),
      sourceUrl: httpUrl(it?.sourceUrl)
    })
  );
}

/** A knowledge tool's `{ items, sourcesUnavailable }` → its history form. @param {any} output */
export const persistItems = (output) => ({
  items: Array.isArray(output?.items) ? output.items.map(slimItem) : [],
  sourcesUnavailable: strings(output?.sourcesUnavailable)
});

/** @param {unknown} v @param {number} max */
const capped = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/**
 * Model-written options → a card the window can key by id: deduped by id,
 * ≤ 8, label ≤ 80, hint ≤ 200, question ≤ 200; null without a usable option.
 * @param {any} output @returns {OptionsCard | null}
 */
function toOptions(output) {
  const seen = new Set();
  const options = [];
  for (const o of Array.isArray(output?.options) ? output.options : []) {
    const id = capped(o?.id, 64);
    const label = capped(o?.label, 80);
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    options.push(
      /** @type {OptionsCard['options'][number]} */ (
        compact({ id, label, hint: capped(o?.hint, 200) })
      )
    );
    if (options.length === 8) break;
  }
  if (!options.length) return null;
  return { question: capped(output?.question, 200) ?? '', options, multi: output?.multi === true };
}

/** Non-empty strings joined with " · ". @param {unknown[]} parts */
const meta = (parts) => parts.filter((p) => typeof p === 'string' && p).join(' · ') || undefined;

/** MEM curriculum hits → `curriculum` cards (the w3id URI is an id, never a link). */
const curriculumItems = {
  /** @param {any} output @returns {import('./items.d.js').Item[]} */
  entries: (output) =>
    (Array.isArray(output?.entries) ? output.entries : [])
      .filter((/** @type {any} */ e) => str(e?.uri) && str(e?.label))
      .map(
        (/** @type {any} */ e) =>
          /** @type {import('./items.d.js').Item} */ (
            compact({
              type: 'curriculum',
              id: e.uri,
              title: e.label,
              subtitle: meta([e.subject, e.schoolType, e.grade]),
              curriculum: str(e.curriculum?.title),
              parent: str(e.parent)
            })
          )
      ),
  /** @param {any} output @returns {import('./items.d.js').Item[]} */
  curricula: (output) =>
    (Array.isArray(output?.curricula) ? output.curricula : [])
      .filter((/** @type {any} */ c) => str(c?.id) && str(c?.title))
      .map(
        (/** @type {any} */ c) =>
          /** @type {import('./items.d.js').Item} */ (
            compact({
              type: 'curriculum',
              id: c.id,
              title: c.title,
              subtitle: meta([c.state, c.schoolType, c.subject, strings(c.grades).join(', ')])
            })
          )
      )
};

/**
 * A sheet the worksheet editor's MCP server made: its draft id, the link that opens it in the
 * editor and the outline (one line per block, with the ids `change_sheet` needs). Null unless the
 * link is a draft link for that very id — https, or http on this machine for development.
 * @param {any} output @returns {{ draft: string, link: string, outline: string } | null}
 */
export function sheetOf(output) {
  const draft = output?.draft;
  const link = output?.link;
  if (typeof draft !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(draft)) return null;
  if (typeof link !== 'string' || !link.endsWith(`/draft/${draft}`)) return null;
  if (!/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/)[^\s?#\\]*$/.test(link))
    return null;
  if (link.includes('/../') || link.includes('/./')) return null;
  return {
    draft,
    link,
    outline: typeof output.outline === 'string' ? output.outline.slice(0, 2000) : ''
  };
}

/** The button under an answer that made or changed a sheet. @param {any} output @param {ToolActionCtx} ctx @returns {ToolAction[]} */
const sheetActions = (output, ctx) => {
  const sheet = sheetOf(output);
  return sheet
    ? [
        {
          label: ctx.openSheetLabel ?? 'Arbeitsblatt öffnen',
          href: sheet.link,
          target: '_blank',
          rel: 'noopener'
        }
      ]
    : [];
};

// local wall clock, `YYYY-MM-DD` (all day) or `YYYY-MM-DDTHH:MM`; the zone is the user's own
const EVENT_TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/;

/**
 * A `propose_event` result as the calendar form needs it; null when it carries no title or
 * start. Server and window read it through this one function: model output is untrusted.
 * @param {any} output @returns {ProposedEvent | null}
 */
export function eventOf(output) {
  const e = output?.event;
  const title = str(e?.title)?.trim().slice(0, 200);
  const start = str(e?.start);
  if (!title || !start || !EVENT_TIME.test(start)) return null;
  const end = str(e?.end);
  const community = str(output?.community);
  return /** @type {ProposedEvent} */ (
    compact({
      title,
      start,
      // an end of another kind (a date for a timed start) or before the start is dropped
      end:
        end && EVENT_TIME.test(end) && end.length === start.length && end >= start
          ? end
          : undefined,
      location: str(e?.location)?.slice(0, 300),
      description: str(e?.description)?.slice(0, 2000),
      community: community && /^[0-9a-f]{64}$/.test(community) ? community : undefined
    })
  );
}

/** "Termin anlegen" and, with a community, "Als Call im Kanal planen". @param {any} output @param {ToolActionCtx} ctx @returns {ToolAction[]} */
const eventActions = (output, ctx) => {
  const event = eventOf(output);
  if (!event || !ctx.openEvent) return [];
  return [
    { label: ctx.createEventLabel ?? 'Termin anlegen', run: () => ctx.openEvent?.(event) },
    // a channel meeting is always timed
    ...(event.community && event.start.includes('T') && ctx.planCall
      ? [
          {
            label: ctx.planCallLabel ?? 'Als Call im Kanal planen',
            run: () => ctx.planCall?.(event)
          }
        ]
      : [])
  ];
};

const WORKSHEET_HINT =
  'Wünscht jemand ein Arbeitsblatt, gilt statt der Dokument-Regel: baue es im Arbeitsblatt-Editor. Rufe list_block_types auf, dann describe_block_types für die Bausteine, die du brauchst, dann create_sheet mit dem Titel und allen Bausteinen in einem Aufruf; die Inhalte (Aufgaben, Lückentexte, Lösungen) schreibst du selbst, passend zu Thema und Klassenstufe. Antwortet create_sheet oder change_sheet mit problems, wurde nichts gebaut: korrigiere die Liste und sende sie vollständig noch einmal. Danach sagst du in ein bis zwei Sätzen, was auf dem Blatt steht; der Knopf zum Öffnen erscheint automatisch, die Adresse schreibst du nicht in den Text. Das Blatt ist nicht veröffentlicht: es liegt 14 Tage zum Öffnen bereit, im Editor kann die Lehrkraft es ändern, drucken und Bilder ergänzen. Änderungswünsche an einem gebauten Blatt setzt du mit change_sheet um (draft und Baustein-ids stehen im Ergebnis von create_sheet) und sagst dazu, dass der Knopf das geänderte Blatt als neue Kopie öffnet.';

/** @type {Pick<ToolEntry, 'kind' | 'optional' | 'promptHint'>} */
const WORKSHEET = { kind: 'action', optional: true, promptHint: WORKSHEET_HINT };

const MATERIALS_HINT =
  'Fragen nach Materialien, Angeboten oder Beispielen (was gibt es, welche Materialien): nutze search_content oder search_resources.';

/** @type {Record<string, ToolEntry>} */
export const TOOL_REGISTRY = {
  search_content: { kind: 'knowledge', persist: persistItems, promptHint: MATERIALS_HINT },
  search_resources: { kind: 'knowledge', persist: persistItems, promptHint: MATERIALS_HINT },
  search_events: {
    kind: 'knowledge',
    persist: persistItems,
    defaultItemType: 'event',
    promptHint:
      'Veranstaltungen suchst du mit search_events. Bei Zeitangaben berechne das Datumsfenster aus dem heutigen Datum und übergib es als from/to an search_events; antworte nie, dass du das Datum nicht kennst. Für die Termine einer Community übergib ihren pubkey (hex) aus find_community als community und lass query weg, wenn alle ihre Termine gefragt sind.'
  },
  search_passages: {
    kind: 'knowledge',
    persist: persistItems,
    defaultItemType: 'passage',
    promptHint:
      'Fragen danach, WIE etwas geht oder WARUM (wie, warum, was kann ich tun, was hilft): nutze search_passages und nenne im Satz Titel, Herausgeber und Lizenz der Quelle. Rufe höchstens zweimal search_passages pro Antwort auf (außer für ein Dokument, siehe nächste Regel).'
  },
  find_community: {
    kind: 'knowledge',
    persist: persistItems,
    defaultItemType: 'community',
    promptHint:
      'Fragen mit „welche Community …“: nutze find_community und nenne die Community (oder Communities) im Satz. Willst du Inhalte aus einer Community, übergib ihren pubkey (hex) aus find_community als community an search_content: das findet alles in dieser Community, geteilte und von ihr selbst gepostete Inhalte. authors ist nur für eine Person und wird nicht mit community kombiniert.'
  },
  get_content: {
    kind: 'knowledge',
    persist: persistItems,
    promptHint:
      'Fügt jemand eine naddr (naddr1…) ein, hol den Inhalt mit get_content, statt danach zu suchen.'
  },
  find_people: {
    kind: 'knowledge',
    persist: persistItems,
    defaultItemType: 'person',
    promptHint: 'Fragen mit „wer …“: nutze find_people und nenne die Personen aus den Ergebnissen.'
  },
  show_pages: {
    kind: 'action',
    persist: (output) => ({ ids: strings(output?.ids) }),
    // the one place page ids become buttons (live answers and restored ones); a profile page needs a login
    toActions: (output, ctx) =>
      /** @type {ToolAction[]} */ (
        strings(output?.ids)
          .map((id) => ctx.skillById(id))
          .filter((s) => s && (!s.requiresUser || ctx.npub))
          .map((s) => ctx.skillAction(s, ctx))
          .filter(Boolean)
      ),
    promptHint:
      "Fragen nach den eigenen Nachrichten, Terminen, Lesezeichen, Einstellungen, dem eigenen Profil oder danach, wo etwas in der App ist, beantwortest du mit show_pages (höchstens zwei ids) — ein kurzer Satz davor ist erlaubt. Antworte nie mit 'ich habe keinen Zugriff'."
  },
  propose_event: {
    kind: 'action',
    persist: (output) => {
      const event = eventOf(output);
      if (!event) return null;
      const { community, ...rest } = event;
      return compact({ event: rest, community });
    },
    toActions: eventActions,
    promptHint:
      'Bittet jemand darum, einen Termin anzulegen, einzutragen oder zu erstellen, rufe propose_event auf: Titel, Beginn und Ende als Ortszeit (JJJJ-MM-TTTHH:MM, ganztägig nur JJJJ-MM-TT), dazu Ort oder Link und Beschreibung, wenn genannt. Soll der Termin in eine Community, suche sie zuerst mit find_community und gib ihren pubkey als community mit. Du veröffentlichst nichts selbst: unter deiner Antwort erscheint der Button „Termin anlegen“, der das ausgefüllte Formular öffnet, und mit Community zusätzlich „Als Call im Kanal planen“ — damit plant die Person den Termin als Videocall in einem Kanal der Community und entscheidet dort, ob Gäste per Link teilnehmen dürfen. Sag in ein bis zwei Sätzen, was im Formular steht und welcher Button wofür ist. Fehlen Datum oder Uhrzeit, frage zuerst danach. Sag nie, du könntest keinen Termin anlegen.'
  },
  find_curriculum: {
    kind: 'knowledge',
    optional: true,
    // `id` is a composite filter string, not a citable URI: kept for curriculum_competences only
    toItems: curriculumItems.curricula,
    persist: (output) => ({
      curricula: (Array.isArray(output?.curricula) ? output.curricula : []).map(
        (/** @type {any} */ c) =>
          compact({
            id: str(c?.id),
            title: str(c?.title),
            state: str(c?.state),
            schoolType: str(c?.schoolType),
            subject: str(c?.subject),
            grades: strings(c?.grades)
          })
      )
    }),
    promptHint:
      'Den Lehrplan suchst du mit find_curriculum (Bundesland, Schulart, Fach, Jahrgangsstufe). Gib die id des passenden Lehrplans unverändert als curriculumId an curriculum_competences weiter; die id zeigst du nie.'
  },
  curriculum_competences: {
    kind: 'knowledge',
    optional: true,
    persist: (output) => ({
      competences: (Array.isArray(output?.competences) ? output.competences : [])
        .filter((/** @type {any} */ c) => httpUrl(c?.uri) && str(c?.label))
        .map((/** @type {any} */ c) =>
          compact({ uri: c.uri, label: c.label, topic: str(c?.topic) })
        )
    }),
    promptHint:
      'Kompetenzen nennst du nur aus curriculum_competences. Liefert es keine, sag das offen und frag die Lehrkraft nach ihren Lernzielen — erfinde keine Kompetenzen.'
  },
  search_curriculum: {
    kind: 'knowledge',
    optional: true,
    toItems: curriculumItems.entries,
    persist: (output) => ({
      entries: (Array.isArray(output?.entries) ? output.entries : [])
        .filter((/** @type {any} */ e) => httpUrl(e?.uri) && str(e?.label))
        .map((/** @type {any} */ e) =>
          compact({
            uri: e.uri,
            label: e.label,
            parent: str(e?.parent),
            curriculum: str(e?.curriculum?.title) ? { title: e.curriculum.title } : undefined,
            state: str(e?.state),
            schoolType: str(e?.schoolType),
            subject: str(e?.subject),
            grade: str(e?.grade)
          })
        )
    }),
    promptHint:
      'Fragen, wo ein Thema im Lehrplan vorkommt, welche Kompetenzen ein Lehrplan nennt oder was ein Bundesland in einem Fach vorsieht, beantwortest du mit search_curriculum (Thema, Bundesland, ggf. Fach/Schulart) bzw. find_curriculum/curriculum_competences — nie aus dem Gedächtnis. Nenne Fach, Schulart und Jahrgangsstufe aus den Treffern. Die Treffer erscheinen als Karten über deiner Antwort — fasse sie zusammen, statt jeden einzeln aufzuzählen. Liefern die Werkzeuge nichts oder fehlt das Bundesland, sag das und nenne die verfügbaren Länder (derzeit Bayern, Sachsen, Rheinland-Pfalz, Berlin/Brandenburg).'
  },
  // the block reference is only needed while a sheet is built: history keeps none of it
  list_block_types: { ...WORKSHEET, persist: () => null },
  describe_block_types: { ...WORKSHEET, persist: () => null },
  create_sheet: { ...WORKSHEET, persist: sheetOf, toActions: sheetActions },
  change_sheet: { ...WORKSHEET, persist: sheetOf, toActions: sheetActions },
  propose_options: {
    kind: 'action',
    persist: (output) => toOptions(output),
    toOptions,
    promptHint:
      'Wenn die Lehrkraft zwischen wenigen Möglichkeiten wählen soll (Bundesland, Kompetenzen, Methoden, Materialauswahl), nutze propose_options mit kurzen Labels statt einer Liste im Text; multi: true nur, wenn mehrere zugleich gelten können.'
  },
  lesson_state: {
    kind: 'action',
    persist: (patch) => sanitizeLessonPatch(patch),
    promptHint:
      'Jede Auswahl und jede Bestätigung der Lehrkraft schreibst du sofort mit lesson_state in den Stand (nur die geänderten Felder; phase = die nächste Phase, sobald die laufende damit abgeschlossen ist) — ohne lesson_state gilt nichts als gewählt oder bestätigt. Was im Stand schon steht (Kompetenzen, Plan), suchst du nicht erneut. Planzeilen tragen ihr n und werden nach n zusammengeführt: eine Zeile ohne n wird ignoriert, und kürzer wird der Plan durch lesson_state nicht — soll er kürzer werden, sag das der Lehrkraft, statt ihn zu patchen.'
  }
};

/** A UI tool part's tool name: `tool-<name>` or `dynamic-tool` with `toolName`. @param {any} part */
export const toolNameOf = (part) =>
  part?.type === 'dynamic-tool' ? part.toolName : part?.type?.replace(/^tool-/, '');

/** @param {unknown} name */
export const isKnowledgeTool = (name) =>
  typeof name === 'string' &&
  Object.hasOwn(TOOL_REGISTRY, name) &&
  TOOL_REGISTRY[name].kind === 'knowledge';

/** A knowledge tool's output → its card items. @param {unknown} name @param {any} output @returns {import('./items.d.js').Item[]} */
export const itemsOf = (name, output) => {
  const entry =
    typeof name === 'string' && Object.hasOwn(TOOL_REGISTRY, name)
      ? TOOL_REGISTRY[name]
      : undefined;
  if (entry?.toItems) return entry.toItems(output);
  return Array.isArray(output?.items) ? output.items : [];
};

/** Every action tool's buttons for these (finished) UI tool parts, in part order. @param {any[]} parts @param {ToolActionCtx} ctx */
export const toolActions = (parts, ctx) => {
  const seen = new Set();
  return parts
    .flatMap((p) => {
      const name = toolNameOf(p);
      return (
        (Object.hasOwn(TOOL_REGISTRY, name) && TOOL_REGISTRY[name].toActions?.(p.output, ctx)) || []
      );
    })
    .filter((a) => {
      // a sheet made and changed in one answer is one sheet: one button per link
      if (!a.href || !a.target) return true;
      if (seen.has(a.href)) return false;
      seen.add(a.href);
      return true;
    });
};

/** The option card of the last finished propose_options part, or null. @param {any[]} parts @returns {OptionsCard | null} */
export const toolOptions = (parts) => {
  const part = parts.findLast(
    (p) => toolNameOf(p) === 'propose_options' && p.state === 'output-available'
  );
  return part ? toOptions(part.output) : null;
};
