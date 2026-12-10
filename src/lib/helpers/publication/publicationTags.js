/**
 * Scientific publication (kind 30040, NKBIP-01 "Curated Publications")
 * tag serialization and parsing.
 *
 * We index *external* scientific articles by metadata only, so events carry
 * the NKBIP-01 index tags (`title`, `author`, `i`, `published_on`,
 * `published_by`, `summary`, `type: academic`, `source`) plus AMB-style
 * flattened extension tags for the fields the NIP does not define
 * (structured creators with ORCID, DeStatis subject classification,
 * language, license) — the same extension approach used for kind 30142.
 *
 * Deviation from NKBIP-01: an `academic` publication emits no `a` tags
 * referencing kind 30041 content sections, since its content lives outside
 * Nostr (see `source` / DOI). A `lesson-series` (Termi's teaching series)
 * carries its parts — kind 30023 articles — as `a` tags in reading order.
 */

import { getAMBCreators } from '$lib/helpers/educational/ambHelpers.js';
import {
  getLabelsWithFallback,
  getTagValue,
  getTagValues
} from '$lib/helpers/educational/ambTransform.js';
import { nostrCreditId } from '$lib/helpers/educational/eventTags.js';
import { normalizeOrcid } from '$lib/helpers/educational/orcid.js';
import { isHttpUrl } from '$lib/helpers/safeUrl.js';
import { normalizePubkey } from '$lib/helpers/pubkey.js';
import { unique } from '$lib/helpers/unique.js';
import { normalizeDoi } from './doi.js';

export const PUBLICATION_KIND = 30040;

/**
 * @typedef {import('$lib/stores/educational-actions.svelte.js').Creator} Creator
 *
 * @typedef {Object} PublicationFormData
 * @property {string} title
 * @property {Creator[]} creators
 * @property {string[]} keywords
 * @property {Array<{id: string, label: string}>} subjects - DeStatis Fachsystematik concepts
 * @property {string} [abstract]
 * @property {string} [doi] - bare DOI (`10.x/...`)
 * @property {string} [url] - where the article can be read
 * @property {string} [journal] - journal / publishing venue
 * @property {string} [datePublished] - ISO date (YYYY-MM-DD)
 * @property {string} [inLanguage] - ISO 639-1 code
 * @property {string} [license] - license URL
 * @property {string} [image] - cover/preview image URL
 * @property {PublicationFile} [file] - the actual article file (link or upload)
 * @property {'academic'|'lesson-series'} [type] - NKBIP-01 `type`, default `academic`
 * @property {Array<string | {address: string, relay?: string}>} [parts] - ordered part
 *   addresses (`30023:<pubkey>:<d>`), one `a` tag each; parsed back as addresses
 */

/**
 * @typedef {Object} PublicationFile
 * @property {string} url
 * @property {string} [mimeType]
 * @property {number} [size]
 * @property {string} [sha256]
 */

/**
 * Generate a random 8-character identifier.
 * @returns {string}
 */
function generateRandomId() {
  return Math.random().toString(36).substring(2, 10);
}

/**
 * Build the kind 30040 tag list from publication form data.
 *
 * @param {PublicationFormData} formData
 * @param {string} [dTag] - existing identifier (edit mode)
 * @returns {string[][]}
 */
export function buildPublicationTags(formData, dTag) {
  /** @type {string[][]} */
  const tags = [
    ['d', dTag || generateRandomId()],
    ['title', formData.title],
    ['type', formData.type === 'lesson-series' ? 'lesson-series' : 'academic']
  ];
  for (const part of formData.parts || []) {
    const { address, relay } = typeof part === 'string' ? { address: part, relay: '' } : part;
    if (address) tags.push(relay ? ['a', address, relay] : ['a', address]);
  }

  // NKBIP-01 author tags (one per creator, plain names)
  for (const creator of formData.creators || []) {
    if (creator.name?.trim()) tags.push(['author', creator.name.trim()]);
  }

  if (formData.doi) tags.push(['i', `doi:${formData.doi}`]);
  if (formData.url?.trim()) tags.push(['source', formData.url.trim()]);
  if (formData.datePublished?.trim()) tags.push(['published_on', formData.datePublished.trim()]);
  if (formData.journal?.trim()) tags.push(['published_by', formData.journal.trim()]);
  if (formData.abstract?.trim()) tags.push(['summary', formData.abstract.trim()]);
  if (formData.image?.trim()) tags.push(['image', formData.image.trim()]);

  for (const keyword of formData.keywords || []) {
    if (keyword.trim()) tags.push(['t', keyword.trim()]);
  }

  // AMB-style structured creators; each creator's fields form one
  // consecutive run so `getAMBCreators` can regroup them losslessly.
  // NIP-AMB: a creator with a valid Nostr pubkey carries it as `creator:id`
  // (nostr:npub…, instead of the ORCID) and gets the companion
  // `["p", pk, relay, "creator"]` tag (appendCreatorPTags in
  // publication-actions); without a real name there is no run, only that p
  // tag. The NKBIP-01 `author` index tags above stay for ALL creators.
  for (const creator of formData.creators || []) {
    const nostrId = nostrCreditId(creator);
    if (!creator.name?.trim()) continue;
    if (normalizePubkey(creator.pubkey) && !nostrId) continue;
    tags.push(['creator:type', creator.type || 'Person']);
    tags.push(['creator:name', creator.name.trim()]);
    if (creator.honorificPrefix) tags.push(['creator:honorificPrefix', creator.honorificPrefix]);
    if (creator.affiliationName) tags.push(['creator:affiliation:name', creator.affiliationName]);
    const id = nostrId || creator.orcid;
    if (id) tags.push(['creator:id', id]);
  }

  const lang = formData.inLanguage || 'de';
  for (const subject of formData.subjects || []) {
    if (!subject.id) continue;
    tags.push(['about:id', subject.id]);
    if (subject.label) tags.push([`about:prefLabel:${lang}`, subject.label]);
  }

  if (formData.inLanguage) tags.push(['inLanguage', formData.inLanguage]);
  if (formData.license) tags.push(['license:id', formData.license]);

  // The article file, AMB-encoding style. Single file by design — the
  // positional getAMBEncodings pairing can't disambiguate mixed link/upload
  // runs with heterogeneous optional fields.
  const file = formData.file;
  if (file?.url?.trim()) {
    tags.push(['encoding:contentUrl', file.url.trim()]);
    if (file.mimeType) tags.push(['encoding:encodingFormat', file.mimeType]);
    if (file.size) tags.push(['encoding:contentSize', String(file.size)]);
    if (file.sha256) tags.push(['encoding:sha256', file.sha256]);
  }

  return tags;
}

/**
 * What an edit must carry over that the form has no fields for: a lesson
 * series keeps its type and its parts, each with its relay hint (the address
 * alone would lose where a part lives).
 * @param {any} event
 * @returns {{ type: 'academic' | 'lesson-series', parts: { address: string, relay: string }[] }}
 */
export function publicationKeptOnEdit(event) {
  const { type, parts } = parsePublicationEvent(event);
  const tags = event?.tags || [];
  return {
    type,
    parts: parts.map((address) => ({
      address,
      relay: tags.find((/** @type {string[]} */ t) => t[0] === 'a' && t[1] === address)?.[2] ?? ''
    }))
  };
}

/**
 * Parse a kind 30040 publication event back into form data.
 *
 * @param {any} event
 * @returns {Omit<PublicationFormData, 'parts'> & { type: 'academic' | 'lesson-series', parts: string[] }}
 */
export function parsePublicationEvent(event) {
  const tags = event?.tags || [];

  // Structured creators from creator:* runs; fall back to plain author tags.
  /** @type {Creator[]} */
  let creators = getAMBCreators(event).map((c) => {
    /** @type {Creator} */
    const creator = {
      name: c.name || '',
      type: c.type === 'Organization' ? 'Organization' : 'Person'
    };
    if (c.honorificPrefix) creator.honorificPrefix = c.honorificPrefix;
    if (c.affiliationName) creator.affiliationName = c.affiliationName;
    const orcid = c.id ? normalizeOrcid(c.id) : null;
    if (orcid) creator.orcid = orcid;
    if (c.pubkey) creator.pubkey = c.pubkey;
    return creator;
  });
  // `["p", pk, relay, "creator"]` tags no creator:* run carries (NIP-AMB: a
  // lone p tag, name from the profile). Re-attach them, pairing display names
  // from the author tags a creator:* run didn't claim (author tags are
  // written for all creators, in form order).
  const unclaimedAuthors = getTagValues(tags, 'author');
  for (const c of creators) {
    const i = unclaimedAuthors.indexOf(c.name);
    if (i !== -1) unclaimedAuthors.splice(i, 1);
  }
  const creatorPubkeys = unique(
    tags
      .filter((/** @type {string[]} */ t) => t[0] === 'p' && t[3] === 'creator')
      .map((/** @type {string[]} */ t) => normalizePubkey(t[1]))
      .filter((/** @type {string | null} */ pk) => pk && !creators.some((c) => c.pubkey === pk))
  );
  for (const pubkey of creatorPubkeys) {
    creators.push({
      name: unclaimedAuthors.shift() || '',
      type: /** @type {'Person'} */ ('Person'),
      pubkey: /** @type {string} */ (pubkey)
    });
  }

  if (creators.length === 0) {
    creators = getTagValues(tags, 'author').map((name) => ({
      name,
      type: /** @type {'Person'} */ ('Person')
    }));
  }

  const lang = getTagValue(tags, 'inLanguage') || '';

  // First i-tag carrying a DOI (events may list other identifier schemes)
  const doi =
    getTagValues(tags, 'i')
      .map((v) => normalizeDoi(v))
      .find(Boolean) || '';

  // Article file (first encoding run)
  const fileUrl = getTagValue(tags, 'encoding:contentUrl');
  /** @type {PublicationFile | undefined} */
  let file;
  // rendered as hrefs: only http(s) from untrusted tags
  const source = getTagValue(tags, 'source');
  if (isHttpUrl(fileUrl)) {
    file = { url: fileUrl };
    const mimeType = getTagValue(tags, 'encoding:encodingFormat');
    if (mimeType) file.mimeType = mimeType;
    const size = Number(getTagValue(tags, 'encoding:contentSize'));
    if (Number.isFinite(size) && size > 0) file.size = size;
    const sha256 = getTagValue(tags, 'encoding:sha256');
    if (sha256) file.sha256 = sha256;
  }

  return {
    ...(file ? { file } : {}),
    title: getTagValue(tags, 'title') || '',
    type: getTagValue(tags, 'type') === 'lesson-series' ? 'lesson-series' : 'academic',
    // deduped: tag-derived addresses key the table of contents
    parts: unique(getTagValues(tags, 'a').filter((a) => a.startsWith('30023:'))),
    abstract: getTagValue(tags, 'summary') || '',
    doi,
    url: isHttpUrl(source) ? source : '',
    journal: getTagValue(tags, 'published_by') || '',
    datePublished: getTagValue(tags, 'published_on') || '',
    inLanguage: lang,
    license: getTagValue(tags, 'license:id') || '',
    image: getTagValue(tags, 'image') || '',
    keywords: getTagValues(tags, 't'),
    subjects: getLabelsWithFallback(tags, 'about', lang || 'de'),
    creators
  };
}
