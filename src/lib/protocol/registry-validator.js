// Checks an event's content and tags against the registry-of-kinds schema
// (snapshot: registry-schema.json, refreshed by
// scripts/update-upstream-kinds.mjs).
//
// A port of the Go validator nak uses (fiatjaf.com/nostr/schema), with the
// fixes we made to it locally (docs/protocol/upstream-issues.md): every
// problem is reported, and every type the schema uses is checked. Same
// semantics otherwise: unknown kinds and unknown tags pass; a tag that
// matches several specs is valid when one accepts it; a generic tag spec
// applies only when the kind has no spec for that tag name.

/**
 * @typedef {{ type?: string, required?: boolean, min?: number, max?: number,
 *   either?: string[], next?: ValueSpec, variadic?: boolean }} ValueSpec
 * @typedef {{ name?: string, prefix?: string, next?: ValueSpec }} TagSpec
 * @typedef {{ content?: ValueSpec, required?: string[], tags?: TagSpec[] }} KindSpec
 * @typedef {{ generic_tags: Record<string, ValueSpec>, kinds: Record<string, KindSpec> }} RegistrySchema
 */

const HEX64 = /^[0-9a-f]{64}$/;
const GEOHASH = /^[0-9bcdefghjkmnpqrstuvwxyz]{1,12}$/;

/** @param {string} value */
function parseUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** @type {Record<string, (value: string, spec: ValueSpec) => string | null>} */
const VALIDATORS = {
  free: () => null,
  empty: () => null,
  id: (v) => (HEX64.test(v.toLowerCase()) ? null : 'needs 64 hex characters'),
  pubkey: (v) => (HEX64.test(v) ? null : 'needs 64 lowercase hex characters'),
  addr: (v) => {
    const [kind, pubkey, ...d] = v.split(':');
    if (!d.length) return 'not kind:pubkey:d';
    if (!/^\d+$/.test(kind) || Number(kind) > 65535) return 'invalid kind';
    return HEX64.test(pubkey) ? null : 'invalid pubkey';
  },
  kind: (v) => (/^\d+$/.test(v) && Number(v) <= 65535 ? null : 'not an unsigned integer'),
  relay: (v) => {
    const url = parseUrl(v);
    return url && (url.protocol === 'ws:' || url.protocol === 'wss:')
      ? null
      : 'not a ws or wss URL';
  },
  json: (v) => {
    try {
      JSON.parse(v);
      return null;
    } catch {
      return 'invalid json';
    }
  },
  constrained: (v, spec) =>
    spec.either?.includes(v) ? null : `not one of ${JSON.stringify(spec.either)}`,
  hex: (v, spec) => {
    if (spec.min && v.length < spec.min) return `shorter than ${spec.min}`;
    if (spec.max && v.length > spec.max) return `longer than ${spec.max}`;
    return /^([0-9a-f]{2})*$/i.test(v) ? null : 'not hex';
  },
  lowercase: (v) => (v.toLowerCase() === v ? null : 'not lowercase'),
  timestamp: (v) => (/^\d+$/.test(v) ? null : 'not a unix timestamp'),
  date: (v) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!match) return 'not YYYY-MM-DD';
    const date = new Date(`${v}T00:00:00Z`);
    return date.getUTCDate() === Number(match[3]) ? null : 'no such date';
  },
  geohash: (v) => (GEOHASH.test(v) ? null : 'not a geohash'),
  url: (v) => {
    const url = parseUrl(v);
    return url && url.protocol && (url.host || url.pathname) ? null : 'not an absolute URL';
  },
  giturl: (v) => {
    if (!v.includes('://')) {
      return /^[^@\s]+@[^:\s]+:\S+$/.test(v) ? null : 'not a git URL';
    }
    const url = parseUrl(v);
    return url?.host ? null : 'not a git URL';
  },
  imeta: (v) => (/^\S+ \S/.test(v) ? null : 'not a space-separated key and value')
};

/** Types this validator checks. */
export const VALUE_TYPES = new Set(Object.keys(VALIDATORS));

/**
 * @param {string[]} tag
 * @param {number} index
 * @param {ValueSpec} spec
 * @returns {string | null} problem at `tag[index]` or a later item
 */
function checkItem(tag, index, spec) {
  if (tag.length <= index) return spec.required ? `${tag[0]}[${index}]: missing` : null;
  const value = tag[index];
  if (value !== value.trim()) return `${tag[0]}[${index}]: dangling space`;
  if (!(value === '' && !spec.required)) {
    const validate = spec.type ? VALIDATORS[spec.type] : undefined;
    const problem = validate ? validate(value, spec) : `unknown type ${spec.type}`;
    if (problem) {
      return `${tag[0]}[${index}]: ${spec.type}: ${problem} (${JSON.stringify(value).slice(0, 80)})`;
    }
  }
  if (spec.variadic) return checkItem(tag, index + 1, { ...spec, required: false });
  if (spec.next) return checkItem(tag, index + 1, spec.next);
  return null;
}

/**
 * Every problem of an event against the registry-of-kinds schema. An empty
 * list for a valid event and for kinds the schema does not describe.
 *
 * @param {{ kind: number, content?: string, tags: string[][] }} event
 * @param {RegistrySchema} schema
 * @returns {string[]}
 */
export function validateAgainstRegistry(event, schema) {
  const spec = schema.kinds[String(event.kind)];
  if (!spec) return [];

  /** @type {string[]} */
  const errors = [];
  const contentType = spec.content?.type;
  if (contentType && VALIDATORS[contentType]) {
    const problem = VALIDATORS[contentType](event.content ?? '', spec.content ?? {});
    if (problem) errors.push(`content: ${problem}`);
  }

  const addressable = event.kind >= 30000 && event.kind < 40000;
  const missing = new Set(spec.required ?? []);
  let needsD = addressable;

  event.tags.forEach((tag, i) => {
    if (!tag.length) {
      errors.push(`tag[${i}]: empty`);
      return;
    }
    if (tag[0] === 'd') {
      if (addressable) needsD = false;
      else errors.push(`tag[${i}]: 'd' in a non-addressable event`);
    }
    missing.delete(tag[0]);

    const specs = (spec.tags ?? []).filter(
      (t) => t.next && (t.name === tag[0] || (t.prefix && tag[0].startsWith(t.prefix)))
    );
    if (specs.length) {
      /** @type {string | null} */
      let problem = null;
      for (const tagSpec of specs) {
        problem = checkItem(tag, 1, /** @type {ValueSpec} */ (tagSpec.next));
        if (!problem) return;
      }
      errors.push(`tag[${i}] ${problem}`);
      return;
    }
    const generic = schema.generic_tags[tag[0]];
    if (generic) {
      const problem = checkItem(tag, 1, generic);
      if (problem) errors.push(`tag[${i}] ${problem}`);
    }
  });

  if (missing.size) errors.push(`missing tags: ${[...missing].join(', ')}`);
  if (needsD) errors.push('missing tags: d');
  return errors;
}
