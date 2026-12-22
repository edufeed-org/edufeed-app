// Every Nostr event kind the app reads or writes, and where its definition
// lives. src/lib/__tests__/protocol-kinds.test.js keeps this list in step
// with the code and with the upstream kind registry (upstream-kinds.json,
// refreshed by scripts/update-upstream-kinds.mjs).
//
// Adding a kind: add the entry here first. Picking a NEW kind number for
// something of our own: check upstream-kinds.json and the registry at
// github.com/nostr-protocol/registry-of-kinds, then prefer an existing kind.
//
// status:
//   nip        defined in a merged NIP (spec = the NIP)
//   registered named in the upstream kind registry, defined outside the NIPs repo
//   draft      defined by a spec outside the NIPs repo that is not registered
//   app        defined only by this app (spec = where we wrote it down)
// legacy: read (and deleted) only; the app no longer writes it.

/** @typedef {'nip' | 'registered' | 'draft' | 'app'} KindStatus */
/**
 * @typedef {object} KindEntry
 * @property {number} kind
 * @property {string} name
 * @property {string} spec
 * @property {KindStatus} status
 * @property {boolean} [legacy]
 * @property {string} [note]
 */

/** @type {KindStatus[]} */
export const KIND_STATUSES = ['nip', 'registered', 'draft', 'app'];

/** @type {KindEntry[]} */
export const KINDS = [
  { kind: 0, name: 'User metadata', spec: 'NIP-01', status: 'nip' },
  { kind: 1, name: 'Short text note', spec: 'NIP-10', status: 'nip' },
  { kind: 3, name: 'Follows', spec: 'NIP-02', status: 'nip' },
  {
    kind: 4,
    name: 'Encrypted direct message',
    spec: 'NIP-04',
    status: 'nip',
    legacy: true,
    note: 'for clients that still send NIP-04 DMs'
  },
  { kind: 5, name: 'Event deletion request', spec: 'NIP-09', status: 'nip' },
  { kind: 6, name: 'Repost', spec: 'NIP-18', status: 'nip' },
  {
    kind: 7,
    name: 'Reaction',
    spec: 'NIP-25',
    status: 'nip',
    note: 'also "waves": reactions to a kind 0 profile'
  },
  { kind: 8, name: 'Badge award', spec: 'NIP-58', status: 'nip' },
  {
    kind: 9,
    name: 'Chat message',
    spec: 'NIP-C7, NIP-29',
    status: 'nip',
    note: 'community chat carries `h`'
  },
  { kind: 11, name: 'Forum thread', spec: 'NIP-7D', status: 'nip' },
  { kind: 13, name: 'Seal', spec: 'NIP-59', status: 'nip' },
  { kind: 14, name: 'Direct message', spec: 'NIP-17', status: 'nip' },
  { kind: 15, name: 'File message', spec: 'NIP-17', status: 'nip' },
  { kind: 16, name: 'Generic repost', spec: 'NIP-18', status: 'nip' },
  { kind: 17, name: 'Reaction to a website', spec: 'NIP-25', status: 'nip' },
  {
    kind: 178,
    name: 'Cordn multi-device sync inner event',
    spec: 'Cordn (applesauce MLS channels)',
    status: 'draft'
  },
  { kind: 1018, name: 'Poll response', spec: 'NIP-88', status: 'nip' },
  {
    kind: 1059,
    name: 'Gift wrap',
    spec: 'NIP-59; also CORD-01 streams',
    status: 'nip',
    note: 'NIP-17 DMs (dm-service.svelte.js); Concord streams'
  },
  {
    kind: 1063,
    name: 'File metadata',
    spec: 'NIP-94; NIP-DC for webxdc',
    status: 'nip',
    note: 'image license attestations; webxdc discovery (`m` application/x-webxdc)'
  },
  { kind: 1068, name: 'Poll', spec: 'NIP-88', status: 'nip' },
  {
    kind: 1069,
    name: 'Form response',
    spec: 'NIP-101 draft (Formstr)',
    status: 'draft',
    note: 'also encrypted membership applications'
  },
  {
    kind: 1070,
    name: 'Form request',
    spec: 'app: a form sent to one person (src/lib/helpers/forms.js)',
    status: 'app'
  },
  { kind: 1111, name: 'Comment', spec: 'NIP-22', status: 'nip' },
  { kind: 1621, name: 'Git issue', spec: 'NIP-34', status: 'nip' },
  { kind: 1985, name: 'Label', spec: 'NIP-32', status: 'nip' },
  { kind: 3308, name: 'Concord control edition', spec: 'CORD', status: 'registered' },
  { kind: 3313, name: 'Concord direct invite', spec: 'CORD-05', status: 'registered' },
  { kind: 3320, name: 'Concord publisher consent', spec: 'CORD', status: 'draft' },
  { kind: 8333, name: 'On-chain zap', spec: 'CORD (zaps)', status: 'registered' },
  {
    kind: 8571,
    name: 'Kanban patch',
    spec: 'edufeed kanban editor',
    status: 'app',
    note: 'only routed to the kanban relays here, never read or written'
  },
  { kind: 9000, name: 'Group: put user', spec: 'NIP-29', status: 'nip' },
  { kind: 9001, name: 'Group: remove user', spec: 'NIP-29', status: 'nip' },
  { kind: 9005, name: 'Group: delete event', spec: 'NIP-29', status: 'nip' },
  { kind: 9007, name: 'Group: create group', spec: 'NIP-29', status: 'nip' },
  { kind: 9008, name: 'Group: delete group', spec: 'NIP-29', status: 'nip' },
  { kind: 9009, name: 'Group: create invite', spec: 'NIP-29', status: 'nip' },
  {
    kind: 9010,
    name: 'Group: update pin list',
    spec: 'NIP-29',
    status: 'nip',
    note: 'replaces the WHOLE pin list (`e`/`a` tags, none = clear)'
  },
  { kind: 9021, name: 'Group join request', spec: 'NIP-29', status: 'nip' },
  { kind: 9022, name: 'Group leave request', spec: 'NIP-29', status: 'nip' },
  {
    kind: 9025,
    name: 'Group call pass',
    spec: 'docs/protocol/nip29-call-passes.md',
    status: 'app'
  },
  { kind: 9450, name: 'Webxdc session state', spec: 'Armada webxdc wire format', status: 'draft' },
  { kind: 9735, name: 'Zap receipt', spec: 'NIP-57', status: 'nip' },
  { kind: 9802, name: 'Highlight', spec: 'NIP-84', status: 'nip' },
  { kind: 10000, name: 'Mute list', spec: 'NIP-51', status: 'nip' },
  { kind: 10001, name: 'Pin list', spec: 'NIP-51', status: 'nip' },
  { kind: 10002, name: 'Relay list metadata', spec: 'NIP-65', status: 'nip' },
  { kind: 10003, name: 'Bookmark list', spec: 'NIP-51', status: 'nip' },
  { kind: 10004, name: 'Communities list', spec: 'NIP-51', status: 'nip' },
  { kind: 10005, name: 'Public chats list', spec: 'NIP-51', status: 'nip' },
  { kind: 10006, name: 'Blocked relays list', spec: 'NIP-51', status: 'nip' },
  { kind: 10007, name: 'Search relays list', spec: 'NIP-51', status: 'nip' },
  { kind: 10008, name: 'Profile badges', spec: 'NIP-58', status: 'nip' },
  { kind: 10009, name: 'User groups', spec: 'NIP-51, NIP-29', status: 'nip' },
  { kind: 10015, name: 'Interests list', spec: 'NIP-51', status: 'nip' },
  { kind: 10030, name: 'User emoji list', spec: 'NIP-51, NIP-30', status: 'nip' },
  {
    kind: 10050,
    name: 'DM relay list',
    spec: 'NIP-17',
    status: 'nip',
    note: 'a default is published at signup (DM_RELAYS)'
  },
  { kind: 10063, name: 'Blossom server list', spec: 'NIP-B7 (Blossom BUD-03)', status: 'nip' },
  { kind: 10222, name: 'Community definition', spec: 'Communikey', status: 'draft' },
  {
    kind: 13302,
    name: 'Concord community list',
    spec: 'CORD',
    status: 'draft',
    note: 'self-encrypted'
  },
  { kind: 13303, name: 'Concord invite list', spec: 'CORD', status: 'registered' },
  { kind: 20001, name: 'Presence heartbeat', spec: 'Buzz presence', status: 'draft' },
  {
    kind: 20002,
    name: 'Call broadcast',
    spec: 'docs/protocol/nip29-ephemeral-groups.md',
    status: 'app'
  },
  {
    kind: 20444,
    name: 'Pomegranate operator registration',
    spec: 'Pomegranate',
    status: 'draft'
  },
  {
    kind: 20445,
    name: 'Pomegranate account registration',
    spec: 'Pomegranate',
    status: 'draft'
  },
  { kind: 22242, name: 'Client authentication', spec: 'NIP-42', status: 'nip' },
  { kind: 24133, name: 'Nostr Connect', spec: 'NIP-46', status: 'nip' },
  { kind: 24242, name: 'Blossom authorization', spec: 'NIP-B7 (Blossom BUD-01)', status: 'nip' },
  {
    kind: 24450,
    name: 'Webxdc realtime message',
    spec: 'Armada webxdc wire format',
    status: 'draft'
  },
  { kind: 27235, name: 'HTTP auth', spec: 'NIP-98', status: 'nip' },
  {
    kind: 30000,
    name: 'Follow set',
    spec: 'NIP-51',
    status: 'nip',
    note: 'd=communities: the communities a user follows'
  },
  {
    kind: 30002,
    name: 'Relay set',
    spec: 'NIP-51',
    status: 'nip',
    note: 'per-category app relay overrides, d = <APP_NAME>/<category>'
  },
  { kind: 30003, name: 'Bookmark set', spec: 'NIP-51', status: 'nip' },
  { kind: 30004, name: 'Curation set', spec: 'NIP-51', status: 'nip' },
  {
    kind: 30008,
    name: 'Profile badges (old form)',
    spec: 'NIP-58',
    status: 'nip',
    legacy: true,
    note: 'NIP-58 moved profile badges to kind 10008'
  },
  {
    kind: 30009,
    name: 'Badge definition',
    spec: 'NIP-58',
    status: 'nip',
    legacy: true,
    note: 'old community access control; read and deleted only'
  },
  { kind: 30015, name: 'Interest set', spec: 'NIP-51', status: 'nip' },
  { kind: 30023, name: 'Long-form article', spec: 'NIP-23', status: 'nip' },
  {
    kind: 30024,
    name: 'Long-form draft',
    spec: 'NIP-23',
    status: 'nip',
    note: 'unlisted preview; publishDraft turns it into a 30023'
  },
  { kind: 30030, name: 'Emoji set', spec: 'NIP-51, NIP-30', status: 'nip' },
  {
    kind: 30040,
    name: 'Publication index',
    spec: 'NKBIP-01',
    status: 'registered',
    note: 'types: academic, lesson-series'
  },
  { kind: 30041, name: 'Publication content', spec: 'NKBIP-01', status: 'registered' },
  { kind: 30078, name: 'Application-specific data', spec: 'NIP-78', status: 'nip' },
  {
    kind: 30142,
    name: 'Educational resource (AMB)',
    spec: 'NIP-AMB (edufeed/nips, AMB.md)',
    status: 'draft'
  },
  {
    kind: 30146,
    name: 'Learning module',
    spec: 'wiki article edufeed-learning-module',
    status: 'app',
    note: 'LiaScript or Markdown course (`m` tag)'
  },
  {
    kind: 30168,
    name: 'Form template',
    spec: 'NIP-101 draft (Formstr)',
    status: 'draft',
    note: 'responses are kind 1069'
  },
  { kind: 30175, name: 'Agent persona', spec: 'NIP-AP (Buzz)', status: 'draft' },
  { kind: 30177, name: 'Agent ownership record', spec: 'NIP-AP (Buzz)', status: 'draft' },
  {
    kind: 30222,
    name: 'Targeted publication',
    spec: 'Communikey',
    status: 'draft',
    legacy: true
  },
  {
    kind: 30223,
    name: 'Community section override',
    spec: 'docs/protocol/communikey-groups.md',
    status: 'app'
  },
  { kind: 30301, name: 'Kanban board', spec: 'NIP-100 draft', status: 'draft' },
  { kind: 30302, name: 'Kanban card', spec: 'NIP-100 draft', status: 'draft' },
  {
    kind: 30312,
    name: 'Interactive room',
    spec: 'NIP-53',
    status: 'nip',
    legacy: true,
    note: 'old community meet rooms, redirected only'
  },
  {
    kind: 30313,
    name: 'Conference event',
    spec: 'NIP-53',
    status: 'nip',
    legacy: true,
    note: 'old community meet rooms, redirected only'
  },
  { kind: 30382, name: 'User assertion (trust score)', spec: 'NIP-85', status: 'nip' },
  { kind: 30617, name: 'Git repository announcement', spec: 'NIP-34', status: 'nip' },
  { kind: 30818, name: 'Wiki article', spec: 'NIP-54', status: 'nip' },
  { kind: 31234, name: 'Draft wrap', spec: 'NIP-37', status: 'nip' },
  { kind: 31922, name: 'Date-based calendar event', spec: 'NIP-52', status: 'nip' },
  { kind: 31923, name: 'Time-based calendar event', spec: 'NIP-52', status: 'nip' },
  { kind: 31924, name: 'Calendar', spec: 'NIP-52', status: 'nip' },
  { kind: 31925, name: 'Calendar event RSVP', spec: 'NIP-52', status: 'nip' },
  { kind: 31989, name: 'Handler recommendation', spec: 'NIP-89', status: 'nip' },
  { kind: 31990, name: 'Handler information', spec: 'NIP-89', status: 'nip' },
  { kind: 33301, name: 'Concord invite bundle', spec: 'CORD-05', status: 'registered' },
  { kind: 39000, name: 'Group metadata', spec: 'NIP-29', status: 'nip' },
  { kind: 39001, name: 'Group admins', spec: 'NIP-29', status: 'nip' },
  { kind: 39002, name: 'Group members', spec: 'NIP-29', status: 'nip' },
  { kind: 39003, name: 'Group roles', spec: 'NIP-29', status: 'nip' },
  { kind: 39004, name: 'Group LiveKit participants', spec: 'NIP-29', status: 'nip' },
  {
    kind: 39005,
    name: 'Group pinned events',
    spec: 'NIP-29',
    status: 'nip',
    note: 'relay mirror of the latest 9010 (groups/pins.js folds the 9010 if absent)'
  },
  { kind: 39089, name: 'Starter pack', spec: 'NIP-51', status: 'nip' },
  { kind: 39701, name: 'Web bookmark', spec: 'NIP-B0', status: 'nip' },
  {
    kind: 39737,
    name: 'SKOS concept scheme',
    spec: 'NIP-VOCAB (edufeed/nips, VOCAB.md)',
    status: 'draft',
    note: 'published from the edufeed/vocabs repo'
  },
  {
    kind: 39738,
    name: 'SKOS concept',
    spec: 'NIP-VOCAB (edufeed/nips, VOCAB.md)',
    status: 'draft'
  },
  {
    kind: 39739,
    name: 'SKOS collection',
    spec: 'NIP-VOCAB (edufeed/nips, VOCAB.md)',
    status: 'draft'
  }
];
