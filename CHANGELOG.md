# Changelog

All notable changes to Edufeed are recorded here, newest first. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions are
the `vX.Y.Z` git tags on `main`. Each release section is assembled from the
merge commits of the nostr PRs that landed since the previous tag.

## [Unreleased]

## [0.21.0] - 2026-12-29

### Added

- Meine Inhalte has a third tab, Aktivität: the content you reacted to
  or commented on, newest first, each with a preview of what it was.
- Groups: a NIP-29 host relay (for example Spatia-Arcana) shows its
  threads, articles and calendar beside its channels, on the host's page
  and in the phone tabs. Read-only.
- Calls: a camera quality setting (Low 360p, Standard 540p, High 720p),
  remembered per device. Standard is the new default, so a weak upload
  line no longer makes the own picture lag. Screen shares are encoded at
  the chosen quality, with a new 720p/5 fps data-saving step.
- Scheduled meetings and timed calendar events have a time zone: a
  searchable zone picker, the zone name on the meeting card, invitations
  printed in the meeting's zone. A meeting can be announced in its channel
  as a chat message, so other NIP-29 clients show it too.
- The post composer has the emoji picker of the chat, with custom emojis.
- Pomegranate login can point at any provider of a self-hosted central
  server (`oidc` for Keycloak) under its own name, and an existing key can
  be brought into a Pomegranate account (settings card, or "I already have
  a key" at the first sign-in).
- `/llms.txt` and `docs/guides/agent-nip05.md`: how an agent applies for a
  NIP-05 handle without the web UI.

### Changed

- Message requests from accounts nobody in your network knows fold into
  one line ("N weitere von unbekannten Konten") and open on click. Until
  your contact list has loaded, a sender that cannot be judged yet shows up
  in the Messages view only, not on the dashboard, bell, badge or as a
  toast.
- Channel replies stay in the timeline, with the quote of the message they
  answer, as other NIP-29 clients show them.
- Profile and community banners keep a 3:1 shape instead of a fixed thin
  strip, so faces and pictures are no longer cut off on wide screens.
- Tags the app writes follow the specs: reposts carry relay hints, custom
  emoji urls are trimmed, calendar events get one `h` tag per community.

### Fixed

- `/c/messages` became unresponsive with many direct messages. With 1500
  messages and a long conversation open it blocked the browser for over two
  minutes and used 2.2 GB; it now loads in the time decryption takes, and
  typing stays smooth. A file you sent to a stranger now counts as an
  answer that moves the conversation out of the requests.
- A mention in a foreign NIP-29 group links to the relay it was seen on
  instead of the deployment's groups relay.

### Deploy notes

- New, optional: `POMEGRANATE_PROVIDER` (default `google`) and
  `POMEGRANATE_LABEL` (default `Google`). Leave both unset on prod for
  now: **how Pomegranate is deployed with our Keycloak setup has to be
  decided before it goes live** (laoc, 2026-12-29). `oidc` needs a
  self-hosted Pomegranate central in front of Keycloak and operators that
  speak generic OIDC, which upstream does not have yet.
- CI now runs `pnpm check`, lint and the full test suite before building
  an image; no image is published for a red commit.

## [0.20.3] - 2026-12-14

### Fixed

- The curriculum picker (Lehrplanbezug) showed an empty list when a step
  could not be loaded. Schulart, Schulfach, Lehrplan and the topic list now
  show the error with "Try again"; the selections above stay. A topic whose
  sub-topics could not be loaded shows the error and loads on the next
  expand.

### Changed

- The privacy policy and `.env.example` name the Lehrplan data source:
  `sparql-mirror.mem.edufeed.org`, the edufeed mirror of FWU's
  `mem.bmi.fwu.de/sparql`.

### Deploy notes

- `SPARQL_ENDPOINT_URL=https://sparql-mirror.mem.edufeed.org/sparql`
  (already set on dev and prod).

## [0.20.2] - 2026-12-12

### Changed

- Far less is downloaded from relays. Measured for an account with 587
  follows: a first profile page load on a device went from 194 MB to about
  10 MB, a first home page load from 143 MB to about 18 MB, a repeat home
  page load from about 30 MB to about 9 MB. In detail:
  - The follower number on a profile is a NIP-45 count; the follower lists
    load only when the list is opened. The number is now the highest count a
    relay reports (it was "500+").
  - "Is this person in my network" asks for three signed contact lists per
    person, not for every list.
  - New followers are looked for since the last look (an hour of margin),
    not across all contact lists on every page load.
  - Profiles and relay lists of the people you follow are read from the
    local cache and only asked for when they changed since the last look.
  - Community content is loaded by negentropy sync (NIP-77): a relay sends
    only what the device does not have yet. Relays without NIP-77 are asked
    as before.
  - Reposts in communities are resolved in batches, not one request each
    (about 6,300 requests on a home page load, now about 1,900).
- One-shot reads answer a relay's `auth-required` with the active account
  and ask again. The relay then knows which account is reading.
- Pictures of people outside your network stay blurred on their profile
  and in follower lists, with two exceptions now: files on the deployment's
  own Blossom server are always shown, and so are people who hold a NIP-05
  handle on one of the deployment's domains. Inbox folding is unchanged.

### Fixed

- Profile pages showed few or no notes for people whose notes are on other
  relays than the indexers: notes and reposts are asked from the note
  relays, so the request no longer ends before they arrive.
- Cached contact lists were mostly invisible after a reload (nostr-idb lost
  reads of large events in Chrome) and were downloaded again.
- Profile pages in gated mode missed a person's newest notes when these sit
  on a relay that wants a login signature and the signature did not arrive
  in time (not logged in, read-only account, signer still connecting): the
  profile page now also asks the fallback relays for that person's notes
  and reposts.

### Deploy notes

- No new settings. The build applies a patch to nostr-idb 6.2.0
  (`patches/nostr-idb@6.2.0.patch`); a local checkout needs `pnpm install`.
- `purplepag.es` ignores `limit` and is left out of the capped contact-list
  requests (fixed list in `src/lib/loaders/followed-by.js`).
- The blur exceptions follow existing settings: the own server is
  `DEFAULT_BLOSSOM_SERVERS` while the upload gate is on, the domains are
  `BLOSSOM_ELIGIBLE_NIP05_DOMAINS`. With `PROFILE_IMAGE_UPLOAD_NSEC` set,
  avatars of accounts that are not eligible land on the own server too and
  are shown unblurred.

## [0.20.1] - 2026-12-11

### Fixed

- Membership applications (`/admin/membership`): a row could show another
  applicant's address and form answers, and "Adresse bereits vergeben" for
  an address the applicant already holds; which rows were wrong changed on
  every load. The page decrypted every application again each time one
  finished (2022 calls for 56 applications), and under that load the nos2x
  extension returned the answer of a different call. Each application is now
  decrypted once, one after the other.

## [0.20.0] - 2026-12-10

### Added

- Notes: the repost button works. It opens a menu with "Repost" (NIP-18) and
  "Quote" (opens the post composer with the note prefilled), shows how many
  reposts and quotes a note has and is marked when one is yours. It is on
  the note card and on the note's own page. The zap button, which did
  nothing, is gone until zaps exist.
- Calls: a host or co-host can set a timer for a phase of a meeting (minutes,
  optional name). Everyone in the room sees the countdown, hears two beeps
  at zero and sees "Zeit abgelaufen". Not yet: pause, a list of phases,
  breakout rooms.
- Profile pictures and banners of accounts that may not upload to the
  deployment's Blossom server yet go through the app server to that server
  instead of a public third-party server (off unless configured, see Deploy
  notes).
- Termi prepares a calendar event on request: buttons under the answer open
  the calendar form filled in, or plan it as a call in a community channel.
  Termi publishes nothing itself.
- Termi: a planning request in the general chat starts the lesson planner.
- Termi: the planner states a goal for the whole series before the lesson
  goals; an answer that asks for "Passt so" offers it as a button.
- Termi: the launcher shows a dot when an answer finished while the window
  was closed (desktop and phone).
- Bookmarks: tags can be set in the bookmark dialog; a PDF behind a download
  link takes a page reference and the viewer opens at that page.

### Changed

- Privacy text: feedback on Termi answers is also evaluated with an AI
  assistant (Claude, Anthropic); section 7 and the feedback dialog say so.
- Events that tag people pick each person's read relays by reach (two per
  person, shared relays first) and skip relays this device found
  unreachable, instead of taking the first two of the list.

### Fixed

- A reply to a comment under a note was written as a kind 1111 comment
  rooted at that comment and never showed in the thread. Replies under a
  kind 1 note are now kind 1 replies with the note as root; other clients
  show them too. Replies already published in the old shape stay hidden.
- Comments are also looked for on the relays of the people who commented,
  and a reply always goes to the read relays of the comment's author.
- Calls: full screen keeps the dock, the chat and the participant list, so
  you can unmute or leave without leaving full screen.
- Calls: a logged-in account that opens a guest link keeps the app around
  the call; a member of the channel is sent to the channel.
- A tab left open across a deploy offers the reload during a call once a
  part of the app failed to load (the chat panel in a call did not open).
- Badges with long text wrap inside their border.
- Bookmarks: a bookmark is found under its real URL (the three-dot menu is
  back), large PDFs open in the viewer, relative links and images of a
  reader article point at the source site.
- Termi: clearer line when another model answered; the answered dot on
  phone launchers; curricula with the same title ask for the school type.

### Security

- Only http(s) values from event data become links: the website on a
  profile, license links on learning resources and in the citation box,
  source and file of a publication, the source of an image attestation, and
  the approval URL a bunker sends at login. Anything else shows as text.
- A Content-Security-Policy for scripts: only the app's own files and
  SvelteKit's nonced inline scripts run, so an injected script, inline
  handler or `javascript:` URL does not. Relays, images and media stay open.

### Deploy notes

- New, optional: `PROFILE_IMAGE_UPLOAD_NSEC` (a dedicated key; its pubkey
  must be on the Blossom server's upload allowlist) turns the profile image
  path on. `PROFILE_IMAGE_UPLOAD_LOG` (file on a mounted volume) keeps the
  upload log across redeploys; it is the only link between a stored image
  and the account that uploaded it. Unset = behaviour as before.
- No relay changes.
- The script policy is new: check the PDF viewer, call backgrounds, webxdc
  apps, the LiaScript frame and the login flows after the deploy.

## [0.19.11] - 2026-12-07

### Changed

- The kind 1 composer is called "Post verfassen" ("Write a post") in the
  create menu and in its own title, instead of "Notiz verfassen". Its "Inhalt
  einbetten" field and community picker are gone: a `nostr:` link pasted
  into the text still shows as a card, and a post started inside a community
  still goes to that community.
- The EKKW metadata profile in the resource form is named
  "Religionspädagogisch" ("Entwickelt in Kooperation mit der EKKW-EKHN").
- Termi can find the events of a community (`search_events` takes
  `community`, the query is optional).

### Fixed

- Termi: closing the window while an answer is running no longer stops it;
  reopening shows the finished answer.
- Termi: curriculum competences come from the chosen curriculum's tree
  again (MEM changed the shape of `get_kompetenzen`, which returned nothing).
- Termi: a run no longer ends as tool calls without an answer; the last
  allowed step is told to answer in text.

### Deploy notes

- No new environment variables.

## [0.19.10] - 2026-12-07

### Fixed

- A profile link such as edufeed.org/p/<npub> (used by the WordPress
  nostr-feed plugin) sometimes opened the "Communities" tab instead of
  "Beiträge": when the communities count loaded before the posts count, the
  page fell back to Communities and stayed there. It now returns to the tab
  the visitor asked for once that tab has entries.

### Changed

- Browser cache upgraded to nostr-idb 6, which indexes replaceable and
  addressable events by their storage key itself; the v0.19.7 patch for
  stale same-session reads is gone. Existing browser caches are migrated in
  place and keep their events.

### Deploy notes

- No new environment variables.

## [0.19.9] - 2026-12-07

### Changed

- The calendar loads much less on later visits. A month, week or day view
  remembers when a relay last answered its date window in full; for a day
  afterwards it shows the stored events at once and asks only for newer ones
  (second visit on edufeed.org: 1.1 MB to about 160 kB). The "latest 40
  events" request that ran on every app start is gone.
- New setting `CALENDAR_DATE_RELAYS`: relays the deployment trusts to hold
  every calendar event. When one of them answers a date window, the calendar
  no longer walks the full history of the other calendar relays; if it fails,
  the walk runs as before (first visit on edufeed.org: 2.8 MB to 0.9 MB).

### Deploy notes

- New optional `CALENDAR_DATE_RELAYS` (comma list). Set
  `CALENDAR_DATE_RELAYS=wss://amb-relay.edufeed.org` on edufeed.org and
  dev.edufeed.org. Not on RPI: amb-relay does not hold relay-rpi's events.

## [0.19.8] - 2026-12-05

### Added

- Channel messages can be selected several at a time: the tick button on a
  message starts a selection, a click on further messages adds them, and a
  bar takes the composer's place. "Kopieren" copies the selection (several
  messages with sender and time, oldest first); channel admins can also
  delete all selected messages at once, with one confirmation.

### Deploy notes

- No new environment variables.

## [0.19.7] - 2026-12-05

### Fixed

- Calendar events, lists and profiles stored in the browser cache during a
  visit are found again in that same visit. The cache library indexed them
  under the wrong key, so a page that had already looked once saw nothing new
  until the next reload.

### Deploy notes

- No new environment variables.
- `wss://amb-relay.edufeed.org` now answers a calendar date window in full
  (all events, up to 2000) and announces NIP-52; edufeed.org and dev list it
  in `CALENDAR_RELAYS` next to relay.edufeed.org.

## [0.19.6] - 2026-12-05

### Changed

- The calendar and `/discover` no longer download every calendar event again
  on each visit. The first visit pages a relay as before (about 1.7 MB);
  within a day, later visits take those events from the browser cache and ask
  the relay only for newer ones. Measured on `/calendar`: 0.6 MB instead of
  4.4 MB on a later visit, with the same events on screen. A full pass runs
  again after a day, after a failed or interrupted pass, and when the browser
  cache is empty.

### Deploy notes

- No new environment variables.
- A relay that answers date-range queries for calendar events (NIP-52 in its
  relay info) can be listed in `CALENDAR_RELAYS` next to the general relay:
  it returns the events of a date window in one request, also those the
  1000-event pass no longer reaches. The other relays are still read.

## [0.19.5] - 2026-12-04

### Changed

- Pages load with far fewer relay requests and less work in the browser.
  Measured per page load: the group chat page sends about 210 requests
  instead of 630 to 1,090, the dashboard about 200 instead of 290; on a slow
  device the browser is busy about 5.5 s instead of 8.8 s while `/discover`
  loads.
  - Signatures are checked with WebAssembly, and an event that arrives from
    several relays is checked once.
  - Image licences and calendar RSVPs are asked for in batches instead of
    once per card.
  - Your groups list and your personal lists are asked for once per page
    instead of five and eight times.
  - The "who is in the call" watch of a channel no longer restarts with
    every incoming chat message.

### Fixed

- The calendar page could fail with an error card when it was the first page
  to contact a relay.

### Added

- A performance recorder for troubleshooting, off by default: run
  `localStorage.setItem('perf', '1')` in the browser console, reload, then
  `__perf.report()`. It stays in the browser. The scripts used to measure
  this release are in `scripts/perf/`.

### Deploy notes

- No new environment variables.
- strfry relays should allow more than 20 subscriptions per connection
  (`maxSubsPerConnection`; edufeed.org runs 200 since 2026-12-04). At 20 the
  relay silently stops live updates for the subscriptions above the limit.

## [0.19.4] - 2026-12-04

### Fixed

- A reply from an account outside your network no longer shows in full when
  it is the only comment under a note or article (seen with a lone spam
  reply). Such replies now wait behind the "show more" button even when
  nobody you know has commented.

## [0.19.3] - 2026-12-03

### Fixed

- A kind 30142 event without a name is no longer treated as a learning
  resource in a community's learning view, and its detail page shows the
  generic event view instead of an empty resource page.

## [0.19.2] - 2026-12-03

### Fixed

- "Untitled Resource" cards by "Deleted account" no longer appear on the
  learning tab of /discover. Another app stores usernames in the same event
  kind (30142) on public relays; the learning feed now shows only resources
  that carry a name.

## [0.19.1] - 2026-12-03

### Fixed

- Termi no longer shows "Direktnachrichten einrichten" to accounts that
  already have a DM relay list. The check used to give up after 5 seconds;
  it now waits for the relays' answers, and with no answer at all it shows
  nothing and never publishes a default list over an existing one.

## [0.19.0] - 2026-12-02

Unread messages show up everywhere: dots on channels and community chats, a
list on top of the inbox, a sound and a system notification. Notes can carry
licensed images.

### Added

- Notes: "Bild auswählen…" in the note composer adds images through the
  license dialog (upload) or from the image library, several per note. The
  image lands in the text where the cursor was, so you can write before,
  between and after pictures. Readers see the license badge on the images
  of a note.
- Channels and community chats: an unread dot on the rail icon, the channel
  row and the section navigation, app-wide. A channel or a community chat
  can be muted.
- Inbox: unread channels and community chats are listed above the
  notifications.
- New messages: a sound plays while the window is hidden or not focused
  (choose a sound or use your own file) and the tab title shows the unread
  count. System notifications now also come for channel and community chat
  messages, with the app icon and the sender's name, never the message text;
  a mention gives one notification.
- Chat: direct messages and community chat use the same message list, rows
  and composer as channels, and get the "new messages" line.

### Fixed

- Notifications, direct messages and unread dots keep arriving after the
  computer slept, the tab was in the background for a while or the
  connection dropped. RSVPs and poll votes now also arrive live.
- Direct messages: between 768 and 1024 px window width the composer no
  longer reaches under the conversation list.

### Deploy notes

- No new or changed settings, no relay changes.

## [0.18.1] - 2026-11-30

### Fixed

- Groups: saving a group's settings, a community profile or "start a call"
  no longer drops what the app has no control for. An edit now restates the
  banner, the list of supported kinds, subgroup entries and any tag another
  NIP-29 app set, and a community profile save keeps a hidden group hidden.
  This prepares the groups relay for reading an edit as the full state, as
  NIP-29 describes it.

## [0.18.0] - 2026-11-30

The inbox folds notifications from unknown accounts, Termi brings your
groups into the list other apps read, tags open a filtered Entdecken, and an
RSVP can be taken back.

### Added

- Inbox: replies, reactions, comments and mentions from accounts outside your
  network no longer get a row, a bell count or a system notification. The
  inbox page counts them in one line and shows them on click. What was
  written through an Edufeed member relay is never folded.
- Groups: Termi offers to add the groups you are a member of to your groups
  list (kind 10009), in one click. Other NIP-29 apps such as Flotilla find
  your groups through that list; groups you were added to by an admin or
  joined elsewhere were missing from it.
- Entdecken: a tag filter like the calendar's. A tag on an article, learning
  resource, publication or event opens the matching Entdecken tab with a
  removable "Tag: #x" chip. The text search also matches tags.

### Fixed

- RSVP: clicking the answer that is already selected takes it back. Before,
  it asked you to sign the same answer again and nothing changed.
- RSVP: the button you clicked no longer disappears while your signer is
  asked; it shows a small spinner.
- Hashtags keep the spelling you typed in every form (calendar, article,
  wiki, forum thread, image keywords); duplicates are dropped regardless of
  case.
- Event cards: a tag link inside a card opens the tag and no longer also
  opens the event with a full page load.

### Changed

- Docker image: the runtime image no longer contains npm and pnpm (the
  source of the scanner findings in tar, pacote and sigstore) and is built
  on a fresh base image.

### Deploy notes

- No new or changed settings, no relay changes.
- The inbox fold relies on `MEMBER_RELAYS` (set since v0.15.5); a relay
  listed there must have a spam write policy.

## [0.17.3] - 2026-11-26

Fixes for the create menu and for sharing into communities.

### Fixed

- Create menu: an action no longer shows twice. The action that fits the page
  you are on (a bookmark in a Lesezeichen area, an event in the calendar) is
  highlighted in orange where it already sits, on the phone and on desktop.
- Create menu on desktop: the tooltip of a tile in the first row is no longer
  cut off at the top of the menu.

### Changed

- Sharing into communities (bookmark, "Vorhandenen Inhalt teilen" and event
  dialogs): the community you are in is shown on top, already ticked. The
  other communities open with "In weiteren Communities teilen". Each
  community shows its picture; "Alle auswählen" and "Alle abwählen" are gone.

### Deploy notes

- No new or changed settings, no relay changes.

## [0.17.2] - 2026-11-25

One fix for the learning tab on Entdecken.

### Fixed

- Entdecken, Lernmaterialien: publications from other Nostr apps (web
  captures, graph data, magazines, book chapters) no longer show up as
  "Publikation" cards. They came from the general relays when gated mode was
  off. A publication is listed only when it carries a title, a type and a
  language, which everything published through Edufeed and its importers has.

### Deploy notes

- No new or changed settings, no relay changes.

## [0.17.1] - 2026-11-25

One fix for the learning resource page.

### Fixed

- Learning resources: "Verwandte Ressourcen" lists only resources linked as
  part, whole or source. A resource published through a form with vocabulary
  fields showed its selected concepts there (target group, topics, methods
  and so on). A repeated relation tag no longer breaks the page.

### Deploy notes

- No new or changed settings, no relay changes.

## [0.17.0] - 2026-11-25

Termi builds worksheets in the worksheet editor; two fixes for the inbox and
the community sidebar.

### Added

- Termi: asked for a worksheet, it builds one in the edufeed worksheet editor
  (tasks, cloze texts, multiple choice and the other blocks) and answers with
  a button "Arbeitsblatt öffnen". The sheet opens in the editor, where it can
  be changed, printed and published; follow-up wishes change the same sheet.
  Off unless `WORKSHEET_MCP_URL` is set.

### Changed

- Termi's prompt no longer names tools a deployment has switched off (the
  curriculum tools with `MEM_MCP_URL=none`, the worksheet tools without
  `WORKSHEET_MCP_URL`).

### Fixed

- Inbox: a community that merely claims a group in its own kind 10222 can no
  longer pull the "you were added" and channel-mention links to its page. A
  claim counts only when it names the group's relay; among several, the
  community the user joined wins.
- Community sidebar: dragging shows one drop line per slot, and none where a
  drop would change nothing.

### Deploy notes

- New, optional: `WORKSHEET_MCP_URL=https://mcp.worksheet.edufeed.org/mcp`
  switches the worksheet tools on. What the model writes for a sheet is sent
  to that server and kept there as a draft for 14 days, readable by anyone
  with its link. No relay changes.

## [0.16.3] - 2026-11-25

Patch release: Konfi step of the EKKW/EKHN metadata form, people lists and
the curriculum picker.

### Added

- People lists: add a person to one of my lists from their profile; a new,
  empty list shows its owner the add-person row.

### Fixed

- EKKW/EKHN form, Konfi-Arbeit: steps 4a and 4b no longer open with an error
  on screen; errors show for touched fields or after a blocked "Weiter". The
  "+ eigene Angabe" button under Zeitstruktur, its placeholder and the 4b
  line in the error summary show their text instead of the message key.
- Curriculum picker: asks MEM for the asserted edges (states from the
  Bundesland enumeration, children via "hat direkten Teil" in curriculum
  order), so it also works on a store without FWU's inferences graphs.

### Removed

- The Playwright e2e suite; its mock relays moved to the unit-test fixtures.

### Deploy notes

- A deployment offering the EKKW form (`RESOURCE_FORM_VARIANTS` with `ekw`)
  needs `SCHEME_NADDR_LANDESKIRCHEN` and the ten `SCHEME_NADDR_KONFI_*`
  variables; without them the Konfi steps 4a/4b render without fields
  (edufeed.org lacked them until 2026-11-25).

## [0.16.2] - 2026-11-25

Patch release for the calls list on the dashboard.

### Fixed

- Dashboard "Anrufe in deinen Kanälen": "Zum Kanal" and "Beitreten" open the
  channel inside its community instead of the relay's channel directory. Only
  communities the user joined count; without one the link stays on the relay
  view.

## [0.16.1] - 2026-11-24

Patch release for the EKKW/EKHN metadata form (feedback from test run 1).

### Added

- License picker: CC BY-NC-SA 3.0 DE, the license of the RPI-Impulse.

## [0.16.0] - 2026-11-24

Feature release: 32 nostr PRs since v0.15.11. The Termi AI assistant (off
until a deployment sets `TERMI_AI_ENABLED`), calls from the channel list, the
dashboard and one-to-one conversations, the redesigned comment thread, credit
claims and private mutes.

### Added

- Termi AI assistant behind `TERMI_AI_ENABLED`: content search for everyone,
  model answers, lesson planner (Werkbank) and file import for eligible
  accounts, model choice with fallback inside SAIA, Anthropic models for
  listed accounts, capability cards and tour, full view, account setup hints,
  "Weniger passende Treffer anzeigen", thumbs feedback under answers.
- Termi's chat input is now a multiline composer: Enter sends, Shift+Enter
  starts a new line, and it grows up to five lines before scrolling.
- Termi answers read answer-first: the text comes before any cards, cards
  fold to three with a "N weitere anzeigen" row, and the manual expanded
  panel is wider (560 px) with a two-column card grid.
- Termi (signed-in, eligible users) now answers "where is my X" questions
  with a direct button to the right page (inbox, calendar, bookmarks,
  profile, settings, communities) instead of saying it has no access.
- Termi can turn a dropped or attached file (text, PDF, docx, xlsx, odt,
  ods) into calendar events: after a consent prompt naming the GWDG/SAIA
  recipient, it extracts the events, shows them in a preview with an
  "already imported" check, and publishes the ticked rows to your own
  calendar.
- Termi now keeps a conversation history: past chats are listed by title
  and date, can be reopened and continued, or deleted; signed-in users'
  history is encrypted to themselves and synced to their own relays,
  anonymous history stays in the browser tab.
- Termi plant Unterrichtsreihen: sieben bestätigte Phasen, Lehrplan-Kompetenzen
  aus MEM, verschlüsselte Entwürfe, Veröffentlichung als Publikation mit
  Teilen (hinter TERMI_AI_ENABLED).
- Calls: start a call from the channel list; a meeting of an open channel can
  also be listed on the public calendar; the dashboard shows calls running
  now and the scheduled meetings of your channels; a video button in a
  one-to-one conversation starts a quick call.
- Channel chat: messages stack per sender, link previews, the emoji popup
  fits the note dialog.
- Comments: the thread is one paper sheet with hairlines instead of nested
  cards; replies from your network come first, the rest behind a button.
- Credit claims: link a named author of a resource to a Nostr account; the
  Articles tab of a profile shows credited articles ("Beteiligt an").
- Profiles show wiki articles in their own tab.
- Scientific publications (kind 30040) appear on the Lernen tab of /discover.
- New mute entries are private (NIP-51, nip44).
- Learning resource form: own Bildungsstufe "Erwachsenenbildung" and
  validation of the whole form.

### Changed

- The privacy policy's Termi section now covers files sent for calendar
  import and conversation history.
- Termi internals restructured (tool registry, conversation controller, one
  AnswerBubble, answer-action contract, prompt sections, eval gate) —
  user-visible: a tab-neutral "request still running" message; the
  assistant's identity line now uses APP_NAME.
- An AMB resource's creator `p` tag is a companion to the flattened credit.
- Wording: plain words and pointers for non-technical users.
- CommentList owns its heading and has an embedded mode inside cards.
- A confirmed missing relay list is remembered for a minute.
- Build: named re-exports for the Paraglide index (build heap 6.9 GB → 3.5 GB),
  CI build heap raised to 8192 MB; dependency security updates.

### Fixed

- Unfollowing a moderated community leaves it; the groups list follows
  membership.
- Deleting a community on your own key keeps your account; saving a profile
  works again after the profile was deleted.
- Calls: name above chat text, the host can lower a hand, call link preview,
  guest-link hint, menu no longer clipped.
- One slow relay no longer blanks the learning search; relevance search ranks
  by the relays, not by membership.
- Missing comment parents load, ancestor cards render, empty profile tabs are
  hidden, old dates show the year.
- Addressable pins (`a` entries) survive pin updates.
- The curriculum picker loads again; bot badge; Termi closes on an outside
  click; banner from the image library; groups are deleted with their
  community; calendar deletions are asked by event.

### Deploy notes

- Without `TERMI_AI_ENABLED=true` nothing changes for a deployment. Order of
  work and checks: `docs/guides/termi-rollout.md`.
- edufeed.org and dev.edufeed.org: `TERMI_AI_ENABLED`, `TERMI_SEARCH_RELAYS`,
  `TERMI_LLM_BASE_URL`, `TERMI_LLM_API_KEY`, `TERMI_LLM_MODELS`,
  `TERMI_ELIGIBLE_NIP05_DOMAINS`, `TERMI_STATE_DIR` (mounted volume),
  `TERMI_QUOTA_DAILY`, `TERMI_QUOTA_MONTHLY`, `MEM_MCP_URL`,
  `TERMI_FEEDBACK_NPUB` (needs `DM_RELAYS`), and for Anthropic
  `TERMI_EXTERNAL_PUBKEYS`, `TERMI_EXTERNAL_MODELS`, `TERMI_ANTHROPIC_API_KEY`.
  rpi and stil-finder get none of them.
- Needs nope-mcp ≥ 0.8.0 and mem-mcp ≥ 3.0.0 (live since 2026-11-13) and
  pyramid edufeed-v1.27 on the groups relay for quick calls (live).
- `TERMI_LLM_PROVIDER` no longer exists. Never set `TERMI_TRANSCRIPT_DIR` in
  production.
- Users with a NIP-46 signer pair again once: lesson drafts (kind 31234) are
  a new background-signed kind.

## [0.15.11] - 2026-11-20

Safety fix: one nostr PR. A spam account following someone put its name,
avatar and profile link into the inbox, one click away from explicit pictures.

### Fixed

- New followers outside your network no longer get an inbox row, bell count
  or system notification. The inbox page counts them in one line ("N weitere
  neue Follower außerhalb deines Netzwerks"), without name, picture or link.
  In your network means: you follow them, at least three of the people you
  follow follow them, or they are one of the deployment's curated authors.
- On the profile of someone outside your network, pictures and videos are
  blurred until "Bilder anzeigen". The follower list blurs the avatars of
  people outside your network.

### Deploy notes

- No new env vars, no relay changes.

## [0.15.10] - 2026-11-20

Search release: five nostr PRs, four for the learning search on /discover and one
that stops the download of all deletion events at page load.

### Added

- The learning search shows only the resources that fit the question. The
  relays judge each hit (topic, and the educational level when the search
  names one); loosely related hits no longer fill the list. When nothing
  fits, the list says "Keine passenden Treffer". A button below the list,
  "Weniger passende Treffer anzeigen", loads the hits that were held back
  into their own section.
- Optional search coordinator: nope-mcp over ContextVM can re-order the
  relays' results across relays. Off unless `SEARCH_COORDINATOR_PUBKEY` is
  set.

### Fixed

- One relay that fails or has no search no longer empties the learning
  search: the other relays' results stay.
- A learning search opened as a link, or shown again after a reload, no
  longer drops the hits of a relay that answers slowly while the page starts
  up (found on `v0.15.10-rc.1`: OERSI's hits were missing and the page said
  nothing fits). The search now asks only the learning-resource relays, so an
  empty search answers as soon as they have.
- The loading spinner on the content tabs of /discover shows one of the app's
  loading quotes; it said "Communities werden geladen..." on every tab.

### Changed

- Pages that list other people's content no longer download every deletion
  event of the listed authors. They ask which deletions name the items on
  screen. On /discover that was 4.6 MB on every page load (3.8 MB from the
  OERSI relay alone) and is now a few kB; pages show their content sooner,
  and a learning search opened as a link no longer waits behind it.

### Deploy notes

- The relays must run amb-relay with the `fit:` search extension (PR #37,
  live on amb-relay, oersi and sodix since 2026-11-20). An older relay reads
  `fit:only` as a field filter and answers without passage ranking.
- No new required env vars. Optional: `SEARCH_COORDINATOR_PUBKEY` and
  `SEARCH_COORDINATOR_RELAYS` turn the coordinator on (set on prod and dev
  since the release, 2026-11-20).

## [0.15.9] - 2026-11-20

### Added

- Every channel's ⋯ menu has "Kanal-Link kopieren": it copies the channel's
  own address (`/groups/<channel>`), which the address bar of a community
  channel doesn't show. Use it to share a channel, or to link a Matrix room
  to it through the Matrix call bridge (`!edufeed link <link>`).

## [0.15.8] - 2026-11-07

Fix release: five nostr PRs from a full code audit (security, server
hardening, failed-publish handling, community relays, cleanup), tested as
`v0.15.8-rc.1` on dev and promoted on the same commit.

### Security

- Content from relays (posts, wikis, learning resources, calendar events,
  bookmarks) can no longer run scripts in the app: the renderers' error
  fallbacks escape their input, structured data can't close its script tag,
  and links taken from event tags or URL parameters only open http(s) or
  in-app addresses. Untrusted HTML keeps only the app's own CSS classes, and
  links opening a new tab always get `rel="noopener noreferrer"`.
- Following or unfollowing someone no longer replaces your whole follow list
  when it hasn't loaded yet or the app only has an old cached copy: the list
  is confirmed on your relays first, and the action is refused with a retry
  hint when that isn't possible.
- Shared webxdc apps in a group can no longer make members sign events
  without limit: state updates keep the advertised one-per-second rate and a
  session stops signing after 500 updates (3,000 live messages).
- Server proxies (`/api/image`, `/api/pdf*`, `/api/reader`, `/api/oer/asset`)
  follow redirects only through the private-network guard and stop reading at
  their size limits; PDF rendering runs at most two jobs at a time.
- `/api/enrich`, `/api/geocode` and metaclean uploads are rate-limited per
  visitor.

### Fixed

- Community content (articles, wikis, calendar events, learning resources,
  forum threads, comments, highlights, bookmarks) now also goes to the relays
  the community declares, enforced ones included; before, most of it reached
  only the app's own relays. Deleting such content reaches those relays too.
- Publishing to a relay that requires login (members-only community relays)
  answers the login itself instead of stalling every later publish on that
  connection.
- Deleting, joining or leaving a community, muting and similar actions report
  an error and undo the change when no relay accepted it, instead of showing
  success and reverting after a reload. Deleting now waits for a relay's
  answer (up to 5 s).
- After switching accounts, the previous account's relay settings and
  follows no longer leak into the new session.
- Calendar pages respect gated mode and personal relay overrides.
- Changes to curated author lists are picked up by background refreshes.
- Calendar subscriptions (ICS): a community feed only lists events from
  people allowed to post in that section (profile lists and NIP-29 group
  rosters); large calendars no longer open thousands of relay connections.
- Link previews, the sitemap and page metadata survive events with invalid
  dates; cached link previews no longer carry the first visitor's query.
- The resource wizard says when the AI metadata lookup timed out, and closing
  the page stops the lookup.

### Removed

- About 11,600 lines of unused code, the stale `package-lock.json` and the
  unused `@sveltejs/adapter-auto` dependency; duplicate pubkey, address and
  hex helpers were merged.

### Deploy notes

- New env var `ADDRESS_HEADER=X-Real-IP` (already live on prod and dev since
  homelab 6b53bd1); without it all visitors share one rate-limit bucket.
- No relay changes needed.

## [0.15.7] - 2026-11-05

Fix release: one nostr PR, released directly without an RC on dev.

### Fixed

- Logging in with a signer app (Amber, bunker QR code or `bunker://` link)
  no longer hangs after the pairing. Every request to the signer waited
  until all relays had answered, and two never accept it: relay.nsec.app,
  which went offline, and nostr.wine, which only takes events from its
  members. So the login, and every signature after it, sat out a 30 s
  timeout although the signer had long replied (measured: 30 / 60 / 67 s
  until pairing, public key and first signature; now 0.6 / 1.1 / 1.5 s). A
  request now goes out as soon as one relay accepts it, also for logins
  restored from an earlier visit.
- The login QR code no longer lists relay.nsec.app, so it is also a little
  smaller. Logins paired before this release still carry that relay; pairing
  again removes it if signing stays slow.
- On wide screens the follow button on a profile has the same light
  background as the other three buttons next to it.

### Deploy notes

- No new env vars.

## [0.15.6] - 2026-11-05

Fix release: one nostr PR, released directly without an RC on dev.

### Fixed

- A badge you awarded yourself (badge issuers often do) now shows up in the
  inbox with the "Annehmen" button. The inbox hid all of your own events, so
  such an award could not be accepted anywhere in the app. The row counts as
  already read: no bell count, notification or Termi hint for something you
  did yourself.

### Deploy notes

- No new env vars.

## [0.15.5] - 2026-11-05

Fix release: one nostr PR, released directly without an RC on dev. Accepted
badges were invisible to everyone but their owner.

### Fixed

- Profile badges are found where they actually are. The badges list (kind
  10008, and the deprecated kind 30008 that older clients like Badger still
  write; both are read and merged, only 10008 is written) is now also looked
  for on the owner's own relays, and each badge's image, name and award on
  the issuer's and owner's relays. Before, a badge accepted in Edufeed often
  showed only for its owner (from the local cache), and a profile with badges
  from other clients showed one of eight, or blank cards dated 1 Jan.
- Accepting a badge on a new device can no longer replace a badges list it
  did not find, dropping badges accepted earlier.
- The badges list is published like a profile: to the profile indexers and
  the deployment's relays, not only to the owner's relays.

### Added

- Members of the deployment (accounts in the NIP-05 directory of
  `NIP05_HANDLE_DOMAIN`) publish everything to `MEMBER_RELAYS` as well,
  whatever their relay list says, so their posts, profile and badges are
  always on the deployment's own relay.

### Deploy notes

- New env var `MEMBER_RELAYS` (comma-separated). edufeed.org and
  dev.edufeed.org: `MEMBER_RELAYS=wss://relay.edufeed.org`. Unset = off.

## [0.15.4] - 2026-11-05

Fix release: two nostr PRs, released directly without an RC on dev.

### Added

- Badge awards (NIP-58 kind 8) that name you show up in the inbox with a
  preview of the badge (image, name, description) and an "Annehmen" button.
  Accepting adds the badge to your profile badges list (kind 10008; an old
  kind 30008 list is carried over), so it appears on your profile. A row
  reads "Angenommen" once the award is in your list, also when another
  client accepted it. New awards get an OS notification and a Termi hint
  while unread. Like every inbox item, only the last seven days are loaded.

### Fixed

- Phone bottom sheets (account menu, community sections) close when pulled
  down, as the grab handle promised: a long pull or a quick flick closes,
  a short pull snaps back. The pull works from the handle and header, and
  from the content while it is scrolled to the top; once the content is
  scrolled, pulling it down scrolls it back as before.

### Deploy notes

- No new env vars.

## [0.15.3] - 2026-11-05

Fix release for the phone menu. One nostr PR, released directly without an
RC on dev: the menu was unusable on phones (rows cut off, nothing scrolled).

### Changed

- The account menu on phones is a bottom sheet instead of the dropdown that
  stacked the hamburger entries on top of the account section: 20 rows in a
  popover taller than the screen, no scroll, two icon sizes, the identity
  buried in the middle, Imprint next to Notifications. The sheet opens from
  the avatar in the community header and from the Navbar's mobile trigger,
  which now shows the avatar when logged in. Logged in it leads with the
  identity row, then three tiles for what people open the menu for
  (Profil, Einstellungen, QR-Code), then Posteingang, Nachrichten, Meine
  Inhalte and Kalender, then Konto wechseln (and Mitgliedsanträge for
  admins), Hilfe and Feedback, a quiet block with the language toggle,
  Verbindung and Impressum/Datenschutz, and Abmelden last. Entdecken and
  Gruppen are gone from the menu (the dock has them); Schlüssel sichern
  lives in Einstellungen. Logged out, the hamburger opens the same sheet
  with Entdecken, Communities, Kalender, Hilfe and an Anmelden button.
  The desktop dropdown is unchanged.

### Fixed

- On community pages the sheet is rendered outside the sticky header: inside
  it the fixed sheet was capped by the header's stacking context and the
  phone dock covered its last rows.

### Deploy notes

- No new env vars.

## [0.15.2] - 2026-11-04

Hotfix for NIP-46 signer logins (Amber, nsec.app). One nostr PR. Released
directly, without an RC on dev: every bunker login ended in a lasting
"Waiting for your signing app…" toast and a second approval round.

### Fixed

- Neither NIP-46 connect flow asked the signer for permissions, so Amber
  approved only the pairing and queued the first signature of every kind for
  manual approval. Login itself triggers one: the groups relay challenges
  with NIP-42 AUTH on connect and the inbox answers it right after login, so
  a kind 22242 sat in Amber's queue and the app's slow-signer hint toasted
  "open your signing app" — that was the second approval the reporter had to
  give, repeated on every reconnect. Both connects (the nostrconnect:// QR
  URI and link, the bunker:// connect, and the Google/Pomegranate login)
  now request `get_public_key`, `sign_event:<kind>` for the kinds the app
  signs on its own (relay AUTH, DM seals, app data, identity lists, webxdc
  frames) plus everyday member kinds — all kinds of one action together,
  e.g. join = 9021 + 10009 — and the nip04/nip44 methods. Signers that
  ignore permissions behave as before; admin, moderator and Concord kinds
  deliberately still prompt once.
- The permission list rides inside the nostrconnect QR code, so it is capped
  (test: the real URI stays at QR version ≤ 25 with error correction L) and
  the QR is rendered at 320 px instead of 250 px; it scales down as a
  square on narrow phones instead of distorting.

### Deploy notes

- No new env vars. Users who paired Amber before this release keep their old
  grant: permissions travel only with the initial connect, so they must log
  out and pair again (QR or "In Signer-App öffnen") to get silent signing.

## [0.15.1] - 2026-11-04

Hotfix for the "added you to a group" inbox notice. One nostr PR. Released
directly, without an RC on dev: every channel invitation sent through the
groups relay landed on the wrong page.

### Fixed

- "X hat dich zu … hinzugefügt" for a NIP-29 channel opened the raw group
  route on the host (`/groups/<relay>'<id>`, with the whole relay's channel
  list beside it) instead of the channel inside its community. The resolver
  matched the group id against the kind-10222 membership roots only; a
  channel's kind 39000 has carried `["parent", rootId]` since subtree
  discovery, which is now followed to `/c/<npub>?view=channels&channel=<id>`.
  Channel @mention and reply rows take the same path, keeping their
  `?message=` anchor. Groups with no known community still open on the host.
- The inbox fetched a group's kind 39000 only for channel mention rows, so an
  "added you" row read "einer Gruppe" and, without the parent, could not find
  its community unless some other page had loaded that event. The 39000 is
  now fetched for kind-9000 rows too; a channel row reads "… zu 🤗 Willkommen!
  · Edufeed hinzugefügt", a community root keeps the community's name.

## [0.15.0] - 2026-11-04

Mobile round: the phone navigation redesign (issue "mobile: navigation is
too complicated"), long pages no longer ending under the dock, a calmer
profile header, QR codes for profiles, pinned messages in NIP-29 channels
and publication chapters. 7 nostr PRs from the 2026-11-04 PR marathon
(smoke-tested on an integration build first); tested on dev as
`v0.15.0-rc.N` before release.

### Added

- Phone dock: Feed – Communities – Erstellen – Posteingang – Entdecken.
  The dashboard root shows the feed on phones. The Communities tab lists
  the joined communities by newest activity with a "neu" badge and opens
  each one in its newest unread section, else the section last opened on
  this device (remembered for 90 days). Inside a community the Bereiche
  chip is a full-width button naming the current section; its sheet also
  lists the channels, so a channel is two taps from anywhere. The phone
  create sheet leads with Notiz, Lesezeichen and Termin. (#6abc231a)
- Pinned messages in NIP-29 channels: moderators pin and unpin chat
  messages (kind 9010 update-pin-list, relay kind 39005, 25 pins), everyone
  sees a bar above the chat with the newest pin and an expandable list; a
  click jumps to the message. Concord channels follow in a separate issue.
  (#887d5a5b)
- QR code for every profile (`nostr:<npub>`, what other Nostr clients
  encode) from the profile menu, and "Mein QR-Code" in the account menu.
  "QR-Code scannen" opens the camera (native BarcodeDetector, else jsQR)
  and opens scanned profiles, notes, events and NIP-05 addresses; an nsec
  is refused with a warning. (#75e55646)
- Profile Publikationen tab nests a book's chapters (NKBIP-01 kind 30040
  sub-indexes) under the book as an "N Kapitel" list; the tab counts
  books, not chapters. (#177709ca)

### Changed

- Profile header: two actions (Nachricht, Folgen) and a "…" menu with Zap,
  QR code and npub copy. The VERIFIZIERT and npub pills are gone; the
  NIP-05 line is the verified marker and keeps its explainer. On phones the
  wave sits on the avatar and the community link is a card; on wider
  screens the actions are one row of equal icon squares with tooltips.
  Follow uses the person-add icon; while following, the person-dash button
  named Entfolgen opens a small confirm dropdown. (#d002a254)
- The phone header loses the community switcher drawer, and the avatar
  menu drops its duplicate Communities and Home rows. (#6abc231a)

### Fixed

- Long /c pages on phones no longer end under the dock: only chat,
  channels and DM pages are bounded to the viewport, every other page flows
  and the dock padding includes the safe-area inset. Flowing /c pages no
  longer scroll sideways (a truncated DM preview widened the inbox), and
  pinned cards on a community's Startseite are full width on phones.
  (#8456a7b9)
- A full `vitest run` exited 1 on an incomplete sha256 mock in the
  LicensedImageInput metaclean test. (#84280348)

### Deploy notes

- No new environment variables.
- Pins: groups.edufeed.org (pyramid edufeed-v1.23) stores a moderator's
  kind 9010 but does not regenerate kind 39005 yet; the app folds the
  stored 9010s, so pins work without a relay change. The pyramid branch
  `pr/pins-39005` adds the regeneration (optional).
- New dependency `jsqr` (scanner fallback), loaded lazily.

## [0.14.0] - 2026-11-03

Calendar round: NIP-52 conformance (exclusive all-day ends, time zones,
locations, RSVPs, ICS feeds), calendar events from NIP-101 forms, plus
scientific publications on the profile and in "Meine Inhalte". 28 nostr PRs
from the 2026-11-03 PR marathon (smoke-tested on an integration build first,
two of them by the outside agent Vonk); tested on dev as `v0.14.0-rc.N`
before release.

### Added

- Calendar events via NIP-101 forms: a `datetime` field (date + time, time
  hidden while the all-day field is checked), anonymous one-time-key
  responses shown as "Anonym", and "Als Termin übernehmen" on every response
  of a calendar form, which opens the event editor prefilled per the
  edufeed calendar-forms wiki rules (same output as the WordPress plugin).
  (#1e6d613e, #591a8993)
- Scientific publications (kind 30040): a "Publikation" shelf in "Meine
  Inhalte" (#0027e257) and a "Publikationen" tab on the profile, shown when
  the person has publications and configurable in the tab editor like the
  other tabs.
- Follower list: search, A–Z index and follow buttons, sorted by name
  (#4ff2ae4e). "N Beiträge" in the profile header jumps to the content tab
  (#966eec52). Links, mentions and hashtags in the profile's About box are
  clickable (#1ecf5a39).
- Video-call chat shows the time of day next to each message (#da53fd46).

### Fixed

- All-day (31922) ends are written and read as NIP-52 exclusive ends: no
  end tag for a one-day event, last day + 1 otherwise. Before, a Mon–Tue
  event read as Monday only in conformant clients. All-day events stay
  visible on their first day (#013d3a5d, #09548e43) and their dates show in
  UTC instead of the viewer's local day (#e7775d8b).
- Time zones: times show in the event's `start_tzid`, an omitted `end_tzid`
  inherits it (#436622e6); the edit form shows and parses times in that zone
  (#47ca9628); a no-op edit keeps timestamps and zone tags exactly
  (#027ed1dc); the grid places timed events on the viewer's actual local day
  (#299b2685); a form draft's times are read in its own zone (#591a8993).
- Time-based (31923) events without an end end instantaneously instead of at
  the end of the UTC day (#b706e396).
- Every `location` tag is kept on edit and shown on cards (#d8f840d8); the
  deprecated `name` tag is read as a title fallback (#0b194e76); tag relay
  hints no longer leak into references, impossible dates like 2026-02-31 are
  rejected (#e0a308dc); address coordinates whose d-tag contains colons
  resolve (#11c909a4).
- The event detail page follows the newest revision and deletions
  (#ad937114); deleting a calendar twin deletes both kind coordinates
  (#01ae4299); renaming a calendar keeps relay hints and foreign tags
  (#33e25c5c).
- RSVPs are also looked up on the event's seen relays and the author's inbox
  relays (#bea77220); an RSVP without a valid status no longer counts as
  accepted (#4cbf416e).
- ICS feeds: DESCRIPTION from the event content, a stable UID per address
  (#28f21cad); events are verified, only the newest revision is kept and
  NIP-09 deletions are honoured (#20216933).
- Security: relay hints in server-side relay reads (OG tags, sitemap, ICS)
  are checked against SSRF before they are dialed (#1c194d85).
- Forms: multi-valued answers are serialised per NIP-101 (`;`-joined)
  instead of "[object Object]" (#3f20da5b).
- Profiles load the author's own content from their NIP-65 write relays too
  (one limit per content type), so a profile no longer shows less than
  "Meine Inhalte"; the "Meine Inhalte" type chips wrap instead of being cut
  off at the edge.

### Deploy notes

- No new env vars.
- All-day events with several days that app versions up to v0.13.0 wrote
  (inclusive end) now read one day shorter; they cannot be told apart from
  conformant events and there is no migration. Re-saving such an event in
  the app keeps the shorter range.

## [0.13.0] - 2026-11-02

People round: followers, a member-first people search and channel @mention
notifications, plus bookmarks on every content page and a set of relay and
loading fixes. 22 nostr PRs from the 2026-11-02 PR marathon (smoke-tested on
an integration build first); tested on dev as `v0.13.0-rc.N` before release.

### Added

- Followers: "N Follower · M Gefolgt" on every profile opens the list (your
  own follows first and marked); the inbox says "X folgt dir jetzt" when a
  contact list newly names you. Followers are a lower bound from one capped
  query ("500+"). (#5e18b1f9)
- People search puts members of the deployment's NIP-05 directory
  (`NIP05_HANDLE_DOMAIN`, read from its `nostr.json`, not from profile claims)
  on top as "Mitglieder - @edufeed.org", in the Personen tab and every people
  picker; a pasted npub / nprofile / hex key shows exactly that person. The
  "Alle" tab gets members first in the author dropdown, a people row, and
  member-first ranking while searching. (#df2256fd)
- Person cards show "Gefolgt von Anna, Jörg und 3 weiteren" (your follows who
  follow them) and education chips (Bildungsbereich, up to three subjects).
  (#5f065c4a)
- Channel @mentions and replies from the groups relay reach the inbox bell
  ("hat dich in #kanal erwähnt", opening the message), and an "@" pill marks
  the community rail icon and channel rows with unread mentions. Community
  chat mention rows now name the community. (#23630822, #12202d07)
- Bookmark button in the header of every content page, beside the ⋯ menu:
  articles (new — they had none), learning resources (moved up from under
  the reactions), calendar events, wikis, forum threads, publications, kanban
  boards and the generic view; article cards get one too. The bookmark menu
  closes on a click outside and on Escape. (#72cdb359)
- List pages: ⋯ menu (share to communities, copy link, raw data; edit and
  delete for the owner) and a search box plus type chips for mixed lists.
  (#9dd0df90)
- Landing: per-panel showcase lists (`LANDING_SHOWCASE_LISTS_LEARNING`,
  `_ARTICLES`, `_EVENTS`; the global list keeps the community wall), one item
  per author before anyone gets a second, materials with a preview first,
  and a rotating community-wall heading. (#f2f00700)
- Relay liveness: unreachable relays are parked per device (applesauce
  RelayLiveness, observe-only), one-shot requests skip parked relays (never
  all of them), and event lookups by id skip them too, so one dead relay no
  longer holds every quote/reference miss for the full stage timeout.
  (#881da8b0, #6c90b9d1)

### Fixed

- `/discover` and article pages crashed ("Failed to construct 'URL'") on an
  article whose `image` tag is a bare filename or a pasted Markdown image;
  such a cover now shows no image (or the Markdown image's URL) instead of
  a 404 on our own origin, in cards, previews, OG tags and GEO content.
  (#b4eb0c54)
- Quoted notes that live only on their hint relay are retried and fall back
  to the author's outbox relays instead of staying "not found" until reload;
  repost targets and `note1` quotes get the same fallback. (#9c4f148a)
- List views fetched every item twice and never retried missing ones; one
  shared list-item hook with retries and author outboxes. (#c0ab128e)
- KIM license types (DINI AG, e.g. LEHRE LADEN resources with attribution +
  shareAlike) render as "CC BY-SA (KIM)" etc. instead of a raw URI, and all
  `license:id` tags are read and kept on edit. (#73c4844b)
- @mentions were unreadable inside your own chat bubbles (#2b2b7033); the
  channel and community chat composer is multiline again (#a78be2a1).
- "1 Ergebnis gefunden" instead of "1 Ergebnisse gefunden" (#61d0d00c).
- GEO stats: GoogleOther is verified against Google's common-crawlers list,
  and error pages no longer count as visits (#20b8e292).
- svelte-check had silently stopped checking: past 20 MB of `.js` + `.svelte`
  the TypeScript language service drops to reduced mode (92 instead of ~9.8k
  files, still "0 errors"). `disableSizeLimit` in `jsconfig.json` plus a
  guard test. (#1088ebec)
- MeetingCard test no longer fails around midnight (#d9f09dd5).

### Changed

- Privacy policy names cleaner.edufeed.org for the optional metadata
  cleaning on upload, and relay.primal.net for NIP-89 app hints (#3b3cd83b,
  #9c4f148a). NIP-89 handler discovery defaults to relay.primal.net
  (`APP_HANDLER_RELAYS`); nos.lol and relay.nostr.band are gone. (#9c4f148a)
- The NIP-101-EDU forms spec moved to the edufeed wiki ("Forms in edufeed",
  d=edufeed-forms). (#5f7c9dc9)

### Deploy notes

- Landing showcase: set all four together (Antiope draft lists on
  relay.edufeed.org; the old `edufeed-landing-schaufenster` list becomes the
  EVENTS list — never edit it in place):
  - `LANDING_SHOWCASE_LISTS` = d=edufeed-landing-communities
    `naddr1qqdk2er4vejk2epdd3skuerfdenj6cm0d4kh2mnfw35k2ucpzamhxue69uhhyetvv9ujuetyw4nx2ety9ehhyeczyq5d0j5uhg8ypavcg0x3e4g8cx539yvhd86yjks08r0jkz4syw9ugqcyqqq82vqtsyfzs`
  - `LANDING_SHOWCASE_LISTS_LEARNING` = d=edufeed-landing-materialien
    `naddr1qqdk2er4vejk2epdd3skuerfdenj6mtpw3jhy6tpd35k2mspzamhxue69uhhyetvv9ujuetyw4nx2ety9ehhyeczyq5d0j5uhg8ypavcg0x3e4g8cx539yvhd86yjks08r0jkz4syw9ugqcyqqq82vqhlmahq`
  - `LANDING_SHOWCASE_LISTS_ARTICLES` = d=edufeed-landing-lesestoff
    `naddr1qqvk2er4vejk2epdd3skuerfdenj6mr9wdjhxar0venqz9mhwden5te0wfjkccte9ejkgatxv4jkgtn0wfnsygpg6l9fewswgr6ess7drn2s0sdfz2gew605f9dq7wxl9v9tqgutcspsgqqqw5cqnjr72c`
  - `LANDING_SHOWCASE_LISTS_EVENTS` = d=edufeed-landing-schaufenster
    `naddr1qqwx2er4vejk2epdd3skuerfdenj6umrdpsh2en9deehgetjqythwumn8ghj7un9d3shjtn9v36kvet9vshx7un8qgsz3472njaqus84nppu68x4qlq6jy53ja5lgj26puud72c2kq3ch3qrqsqqqafstdfx8q`
- Member-first people search needs `NIP05_HANDLE_DOMAIN` (already set where
  membership is on) and amb-relay ≥ 280f389 (indexes every directory member;
  already deployed).
- `APP_HANDLER_RELAYS`: drop nos.lol / relay.nostr.band wherever it is set
  explicitly (unset = the new default).
- No new required env vars.

## [0.12.1] - 2026-10-28

Hotfix for the learning-resource form: picking any Bildungsstufe or Fach in
step 4 crashed the page in 0.12.0. One nostr PR. Released directly, without an
RC on dev, because every AMB submission with a vocabulary pick was broken.

### Fixed

- "Bildungsressource teilen" died with `effect_update_depth_exceeded` as soon
  as a concept was picked from a dropdown (level or subject), and also on a
  restored draft or AI-filled values. The concept picker's heal effect
  (0.11.0) re-emitted every matched value lacking `nostrCoord`, and the form
  keeps concepts as compact `{id, label}`, so each emit came straight back
  until Svelte gave up. The picker now heals or accepts an id once per
  instance and hands it back unchanged afterwards. The calendar event modal,
  the publication form and the educator profile had the same latent loop.
  (#7c8e9419)
- With Bildungsbereich "Extra-Institutionell" both subject pickers (Schule,
  Hochschule) were labeled "Fach / Thema \*", which read as "both required";
  one subject from either list was always enough. The group now shows a
  single required marker plus the hint "Mindestens ein Fach aus einer der
  Listen – es muss nicht aus beiden sein." (#7c8e9419)

### Deploy notes

- No new env vars, no relay changes.

## [0.12.0] - 2026-10-27

Privacy round: the link-preview thumbnail no longer leaks every viewer's IP
address to the linked site, and edufeed.org gets its Datenschutzerklärung as
an in-app page. Plus relay-list health for the user's own NIP-65 list.
Four nostr PRs. Released directly, without an RC on dev (laoc's call).

### Added

- Privacy policy page at `/privacy`: `PRIVACY_POLICY_PATH` names a Markdown
  file rendered server-side (sanitized, re-read when the file changes); the
  edufeed.org text ships in the image as `legal/privacy-policy.de.md`.
  `/api/config` exposes `privacy.enabled`, which shows the "Datenschutz"
  links in the landing footer, the account menu and the mobile menu. Unset
  = 404 and no links, so whitelabel deployments stay as they were.
  (#2bc3456b)
- Relay-list health for the user's kind 10002: each listed relay is probed
  (one REQ for the user's own list + NIP-11) into a per-device history;
  relays that fail on several days get the Termi hint "… ist seit N Tagen
  nicht erreichbar — ersetzen?", whose action edits the latest list in place.
  The settings relay editor shows reachable / unreachable / no answer, rtt,
  "hat deine Relay-Liste", NIP-11 name and auth/paid badges, "Erneut prüfen".
  (#f536a7b8)

### Fixed

- Link-preview cards loaded their Open Graph thumbnail straight from the
  linked site (for YouTube: i.ytimg.com), sending every viewer's IP address
  and user agent to a third party on scroll, without consent. The thumbnail
  now goes through `/api/image` with no fallback to the original URL; the
  title and description were already fetched server-side. (#3e0d383e)
- svelte-check was failing on `main` with 11 type errors since v0.10.1 and
  the v0.11.0 vocab work, which made the pre-push hook reject every push.
  Annotations only, no behavior change. (#ab98510f)

### Deploy notes

- New env `PRIVACY_POLICY_PATH=legal/privacy-policy.de.md` on edufeed.org
  only (homelab `playbooks/deploy_edufeed_app.yml`, prod block). dev, rpi
  and stil keep no policy page until their operators provide a file.
- Relay defaults: drop the dead `nos.lol` from `FALLBACK_RELAYS` in favour
  of `relay.primal.net` and widen `INDEXER_RELAYS` (homelab a3642ec, same
  deploy). Existing users' lists are repaired by the new Termi hint, not by
  the config change.

## [0.11.0] - 2026-10-27

Canonical concept identifiers (NIP-VOCAB revision of 2026-10-27): concepts
without an external URI are now identified by their canonical Nostr URI
`nostr:naddr1…` instead of the raw `nostr:<kind>:<pubkey>:<d>` coordinate,
which was not a NIP-21 URI. Five commits on `main`, no nostr PRs. Cut as
`v0.11.0-rc.1` on dev.edufeed.org before this tag.

### Changed

- Concept pickers (template forms and ext facets) emit the canonical
  `nostr:naddr1…` id for Nostr-published concepts and match stored values
  form-independently, so resources that still carry the legacy form show
  their concept as selected and are never "healed" into another concept.
  A matched legacy value is enriched once with its coordinate and relay.
- Published resources carry one companion
  `["a", "39738:<pubkey>:<d>", <vocab relay>, "<prefix>"]` tag per
  Nostr-published concept (`about`, `educationalLevel`, …, `ext:<form>:<field>`),
  per NIP-VOCAB "Referencing Vocabulary Concepts from Other Events".
- Relation ids (`isPartOf`/`hasPart`) are relay-less canonical naddr; the
  relay hint moves to the relation's `a` tag and is recovered from it on
  edit (NIP-AMB reverse step 9).
- Every publish path (template form, wizard) canonicalises concept ids
  before conversion, so the app never emits the legacy form.
- Ext-facet search filters send both the canonical and the legacy form of a
  concept id: relays match tag values exactly and existing resources store
  the legacy form.
- Dependencies: nostr-vocab-core 0.4.2 (`canonicalIdentifier`,
  `sameIdentifier`, `decodeNostrIdentifier`), amb-nostr-converter
  `0.0.0-e7e6c23` (canonical ids, companion tags, relay-less relation ids).

### Deploy notes

- None. No env vars changed; the two package pins come from the Forgejo
  npm registry via the lockfile.
- amb-indexer 0db1dad (facet canonicalisation) is already on all three
  indexers; existing documents keep their legacy facet value until a
  re-ingest, so one concept can show as two facet values for a while.

## [0.10.1] - 2026-10-27

Patch release: one fix for the membership admin page. Cut as
`v0.10.1-rc.1` on dev.edufeed.org before this tag.

### Fixed

- The membership applications page no longer floods edufeed.org with
  `/.well-known/nostr.json` lookups. The check whether an applicant's
  wished handle is already provisioned re-ran for every still-unknown
  handle each time a row decrypted or an approval changed — O(n²)
  requests that got the admin's IP rate-limited (429) with a dozen open
  applications. Each applicant is now looked up once per page load.

### Deploy notes

- None.

## [0.10.0] - 2026-10-24

Nine PRs: the feeds move to applesauce v7's window-based timeline loader
and gain live updates, /discover is split into hooks and per-tab
components with four fixes on top, inline previews resolve through the
EventStore instead of erroring, blog posts get author credits, licence,
TULLU provenance and drafts with a preview link, and deployments can block
authors and hide bulk calendar sources. `rc.2` adds three more PRs:
NIP-70 protected events with NIP-42 AUTH on the publish path, crawlable
content with a sitemap for search engines and AI assistants (GEO), and
repairs for the five test suites that failed on main; `rc.3` adds the
`SEARCH_INDEXING` switch that keeps staging out of search indexes; `rc.4`
fixes the author pick on /discover; `rc.5` keeps mirrors of partner
content out of search indexes and adds a countdown to the guest call
page; `rc.6` adds a shareable link to each channel meeting. Cut as
`v0.10.0-rc.1` to `rc.6` on dev.edufeed.org before this tag.

### Deploy notes

- New env `BLOCKED_PUBKEYS` (authors hidden everywhere; nothing of theirs
  enters the EventStore or the cache) and `CALENDAR_HIDDEN_PUBKEYS` (bulk
  calendar sources hidden from the global calendar, /discover events and
  the landing by default; readers can show them from the count line).
  Both take npub, hex or the naddr of a NIP-51 kind 30000 list. Only the
  listed authors are hidden — a NIP-24 `bot: true` profile alone hides
  nobody, so OER World Map stays visible while the Bildungsserver and
  EvBildung mirrors are listed (homelab `deploy_edufeed_app.yml`).
- Article drafts are kind 30024 on the longform relay
  (`LONGFORM_CONTENT_RELAY`): its write policy must accept kind 30024
  next to 30023.
- Prod and STIL `CALENDAR_RELAYS` drop `wss://dev.calendar-relay.edufeed.org`
  (the crawlers left it on 2026-10-07; only stale test-mirror events came
  from there).
- GEO (rc.2): new env `GEO_SERVER_CONTENT_SHARE` (share of indexable pages
  that get the server-rendered body; prod 0.5 for the A/B experiment),
  `GEO_ASSIGNMENT_SALT`, `GEO_INDEX_AUTHORS` (accounts whose content is
  indexable besides content published through this deployment and curated
  authors), `SITEMAP_AMB_RELAYS` and `GEO_STATS_DIR` with a volume for the
  daily crawler/referral counters. Prod values are in homelab
  `deploy_edufeed_app.yml` (`edufeed_app_geo_stats: true`). `/sitemap.xml`
  and a dynamic `/robots.txt` are new routes.
- `SEARCH_INDEXING` (rc.3, default true): `false` on a staging deployment
  that mirrors prod content (dev.edufeed.org) gives `robots.txt`
  `Disallow: /` without a sitemap, a 404 sitemap and `noindex` on every
  page, so dev never duplicates edufeed.org in search indexes. Prod, STIL
  and RPI leave it unset. Homelab main sets it for the dev block.
- GEO (rc.5): new env `GEO_ORIGINAL_URLS` (per-account URL templates,
  `<npub>=https://oer.community/{d}/`, for partners whose events don't
  carry a `source` tag yet). Homelab main sets it for prod and dev
  (FOERBICO → oer.community, Jörg Lohrer → joerg-lohrer.de).
- NIP-70 (rc.2): relay.edufeed.org needs NIP-42 AUTH on
  (`strfry_auth_enabled: true`, homelab `deploy_strfry.yml`) — enable it
  only AFTER this app version is deployed, since older builds never
  answered AUTH. Until then the "Protected" toggle reports no accepting
  relay. dm.edufeed.org and the Concord relay stay without AUTH.
- applesauce 6.2 → 7.0 across all packages.

### Added

- Feeds (/discover articles, learning, boards; dashboard relay feed) keep
  a live subscription open: events published while the page is open show
  up at once, and a tab that becomes visible again catches up on what it
  missed.
- Blog posts: a collapsible "Urheberschaft & Lizenz" section credits other
  people as creator or contributor (Nostr contacts or plain names), names
  the licence, and records origin URL and change note as the TULLU rule
  asks. A foreign creator takes the byline on the article page and on
  feed cards ("Veröffentlicht von" names the publisher); the provenance
  block offers a copyable TULLU citation.
- Blog drafts: "Als Entwurf speichern" stores the post as NIP-23 kind 30024. The draft has an unlisted preview page with an "Entwurf" banner,
  appears in no feed, is listed in the owner's "Deine Inhalte", and
  publishes from the banner with credits, licence and provenance intact.
- Deployment lists `BLOCKED_PUBKEYS` and `CALENDAR_HIDDEN_PUBKEYS` (see
  deploy notes); the hidden-sources control sits in the count line
  ("Oktober 2026 · 22 Events · 918 importierte ausgeblendet · anzeigen",
  same on /discover's results line).
- Protected events (NIP-70): a "Protected" toggle (default off) in the
  note composer and the article editor publishes with the `["-"]` tag only
  to relays that advertise NIP-42 and NIP-70, answers the relay's AUTH
  challenge with the active account, names the accepting relays in a
  toast, and shows a lock on note cards, article cards and detail pages.
  Reposts never embed a protected event. Not offered for resources,
  calendar events and comments.
- Crawlable content (GEO): articles, wiki entries and learning resources
  published through this deployment or by curated/listed authors get a
  canonical link, JSON-LD and a server-rendered body that crawlers without
  JavaScript can read; everything else carries `noindex`. `/sitemap.xml`
  lists the indexable pages, `/robots.txt` points at it, and daily crawler
  and referral counters (sums only, no personal data) are written when
  `GEO_STATS_DIR` is set.
- GEO (rc.5): mirrors of partner content get `noindex` and stay out of the
  sitemap, following Google's advice for syndicated content — the
  partner's original keeps the search visibility. A mirror is an event
  with a `["source", <url>]` tag (the blog form's "Ursprung"), a learning
  resource whose d-tag is a URL, or a match of a `GEO_ORIGINAL_URLS`
  template whose page exists. Convention: wiki article "Original sources
  of mirrored content". Articles link their source even without a license.
- Calls (rc.5): the guest landing page shows a countdown button before the
  call window opens.
- Meetings (rc.6): "Link kopieren" on every meeting card. The link
  (`?meeting=<d-tag>`, built from the page the reader is on) opens the
  channel on that meeting: highlighted, with a login prompt when logged
  out, "only members can join" for non-members, "Beitreten ab <time>"
  before the join window, and the focus on "Beitreten" once it opens.

### Changed

- Feeds run on applesauce v7's window-based timeline loader
  (`createTimelineFeed`): per-relay coverage, exhaustion, retry and late
  relays/authors live in the SDK; the v6 block-paging port and its 33 test
  shims are gone. Every one-shot request goes through `fetchEvents` /
  `fetchOutbox` and completes, which also wakes code that waited on
  completion for the first time (inbox RSVP and poll-vote notifications,
  kanban and calendar-management loading states).
- /discover is split into a feeds hook, a learning-search hook, a
  community-scoped-items hook, pure pipeline helpers and per-tab
  components (the route drops from 1861 to 793 lines). The communities
  tab now really pages on scroll.
- Every event inserted into the shared EventStore gets its own prototype,
  so an event held in a deep `$state` can no longer trip Svelte's
  `state_descriptors_fixed` on applesauce's memoization.

### Fixed

- Inline references (an article quoted in an event, a calendar event in a
  post) no longer show "Article not found" or a 15–20 s skeleton: previews
  resolve store-first through the EventStore, a missing target renders
  the identifier badge and upgrades in place, the IndexedDB cache read is
  bounded to 1.5 s, and the loaders run 16 concurrent batches with a 5 s
  stage timeout.
- /discover: switching tabs no longer carries the search to the next tab;
  "Meine Communities" says whether the list is loading, empty or could not
  be loaded; lazy card rendering and the scroll sentinels observe the
  scrolling `<main>` (a 720 px viewport rendered no learning card until
  scrolled); the discover e2e specs match the card variants again.
- Calendar: the Tags and Personen filter panels open towards the left so
  the Personen panel no longer runs past the viewport on wide screens.
- Placeholder boards ("Untitled Board", "Shared 12345") are kept off the
  discover and dashboard feeds.
- /discover (rc.4): picking a person from the search suggestions no longer
  keeps the typed name as a content search next to the author chip (a
  person with content showed 0 results); the imported-events fragment in
  the results line appears on the events and "all" tabs only.
- GEO: a slow relay no longer makes a page answer `noindex` (provisional
  answer for 30 s instead); learning resources need a real description
  (40+ characters) to be indexable.
- Test suites: the five suites that failed on main after v0.10.0
  (CalendarEventPreview, EditProfileModal, SignupModal,
  ResourceFormWizard.edit-prefill, AMBResourceCardInteractive,
  concord-notifications) are repaired; test files only.

## [0.9.0] - 2026-10-22

Ten fixes and features from the issues of the last twelve days: licences
for external images, profile pictures and calendar event pages, a "Meine
Uploads" tab that deletes a file from Blossom together with its
attestation, keywords and subjects on licence attestations, resources a
person is involved in on their profile, a contributor role, the community
owner's seat protected from their own admins, and the iPhone search field
on /discover that lost its focus. Cut as `v0.9.0-rc.1` on dev.edufeed.org
before this tag.

### Deploy notes

- No new environment variables.
- New server endpoint `GET /api/image-hash?url=` (hashes a public image for
  the licence flow; same SSRF/redirect/size guards as `/api/image`).
- The relay half of the owner-seat protection is the pyramid PR
  `pr/creator-keeps-admin` (next `edufeed-v1.23`); until it is deployed the
  guard is client-side only.
- Wiki: edufeed/wikis PR #10 adds the "Indexing" section to
  `license-events-nope` (keywords `t` and subjects `about:*` on kind 1063).

### Added

- Licence for pasted external image URLs: the resource form hashes the
  image server-side and offers "Lizenz angeben"; an existing attestation
  for that hash shows as before. The licence stays optional for external
  URLs.
- Profile and community pages show the licence of the picture and banner
  ("Profilbild: CC BY 4.0 · …") when an attestation exists; no caution is
  shown for unattested avatars.
- "Meine Uploads" tab on your own profile: every file you attested, one row
  per hash, "Entfernen" deletes the blob from its Blossom servers (BUD-01)
  and withdraws the attestation (kind 5).
- Licence attestations (kind 1063) can carry keywords (`t`) and subjects
  (`about:*` from the KIM subject vocabularies) through a collapsed
  "Erschließung (optional)" section of the licence dialog; the licence
  info card shows them.
- Materialien on a profile also list the resources that name the person
  as creator or contributor (`p` tag with role) — flagged "Beteiligt".
- Resource form people input: Urheber:in / Mitwirkende:r role;
  contributors go out as `["p", …, "contributor"]` or `contributor:*` tags
  and are shown as "Mitwirkende:r" on the resource page.

### Fixed

- The community owner's seat can no longer be demoted or removed by the
  admins they appointed (client guard in all roster surfaces, plus a roles
  hint); the relay-side rule follows with the next pyramid release.
- /discover on iPhone: typing into the search field no longer scrolls
  `<main>` to the top and drops the keyboard — the layout's scroll restore
  skips navigations made while a text field has focus.
- `/calendar/event/<naddr>` shows the image licence pill like the card and
  the modal.
- EKKW form: "Rollenspiel" was listed twice in the Methode picker — a stale
  copy of a concept that had moved to `konfi-methode` on one relay; the
  vocabulary loader now re-requests each concept by address once per
  session so a moved concept leaves the list.
- Konfi form: the keywords field was missing from step 4b, so AI-prefilled
  keywords went out unedited.

## [0.8.0] - 2026-10-22

The mobile chrome redesign (labeled dock, Bereiche sheet, plain-words login
and landing), a curated landing showcase, key-backup safety in signup and
logout, community moderators removing other people's content, a generic
view for unknown event kinds, and a round of call and breakout fixes from
the 2026-10-13 user test. First release cut as a release candidate
(`v0.8.0-rc.1` on dev.edufeed.org) before this tag.

### Deploy notes

- `LANDING_SHOWCASE_LISTS` (kind 30000 list naddrs): set it, or the
  logged-out landing shows no live content.
- New communities take their default relays from the communikey relays
  (`COMMUNIKEY_RELAYS`) and their blossom server from
  `DEFAULT_BLOSSOM_SERVERS` — no more hardcoded edufeed production relay.
  Unset means the creation form asks for a relay.
- Optional: `APP_HANDLERS_ENABLED` / `APP_HANDLER_RELAYS` (NIP-89, default
  on); `PUBLIC_BLOSSOM_SERVERS`, `BLOSSOM_ELIGIBLE_PUBKEYS`,
  `BLOSSOM_ELIGIBLE_NIP05_DOMAINS` (Blossom upload gate, off when unset —
  only turn on with a blossom-server that enforces the same rules).
- Guest broadcasts in calls need the groups relay at pyramid
  `edufeed-v1.21` or later (deployed on groups.edufeed.org).
- CI: tags with a `-` (`vX.Y.Z-rc.N`) publish only their own image tag and
  never move `:latest`.

### Added

- Phones: a labeled five-item dock (Start, Entdecken, Erstellen,
  Posteingang, Communities), also inside communities; Termi opens from the
  header; the Posteingang has a Nachrichten tab. Inside a community a
  Bereiche chip opens every section as a bottom sheet, replacing the
  scrolling section bar; the community header gets a back arrow, the
  switcher and a settings gear for owners.
- Landing: plain-words hero with "Konto erstellen" and a showcase of new
  materials, upcoming events, new articles and a community wall — only
  content by, or into, the accounts and communities on the
  `LANDING_SHOWCASE_LISTS`; a visible Anmelden button on phones.
- Signup ends on a "Sichern" step; logging out a key that was never
  downloaded asks first ("Ohne Sicherung abmelden?"); backup files carry
  the account name and a short npub, so two backups no longer overwrite
  each other; "Schlüssel sichern" in the account menu.
- Community owners and moderators can remove other people's content from
  the community (NIP-32 label, kind 1985, `communikey.moderation`); the
  original event is untouched, removals are listed and restorable in the
  community settings.
- Event kinds without a dedicated view open in a generic detail page
  (author, title, content, reactions, comments) with NIP-89 "open in
  another app" links.
- Blossom upload gate: eligibility prediction, fallback to public servers
  on a 401/403, Termi hints to fix the server list.
- Calls: a second tab says "Du bist in einem anderen Tab im Anruf" before
  seating you twice; co-hosts see the breakout panel read-only and may
  broadcast to the rooms.
- Termi tells extension users once when their extension cannot encrypt
  (NIP-44), which DMs, private channels and guest links need.

### Changed

- The account dialog is titled Anmelden, opens as a bottom sheet on
  phones and explains each login method in one line.
- Breakout rooms: "Raum N" everywhere, the call timer survives room
  switches, the banner closes with "Ausblenden".
- Store first, network second: curated/WoT author lists are served from
  cache and refreshed in the background (no splash wait after five
  minutes away), `/discover` renders what is already in the store on
  back-navigation, the webxdc app picker skips known apps.

### Fixed

- Call-pass guests on private channels now hear the host's broadcasts.
- "Link erstellen" for guest links is disabled up front, with the reason,
  when the login cannot encrypt.
- Conversations read on an earlier visit no longer show as unread after a
  reload (read markers only move forward).
- The bookmark menu on a resource page opened behind the sidebar.
- New communities no longer land on the edufeed production relay from
  e2e runs, local checks or whitelabel deployments.
- The call pop-out window no longer turns black on Windows/Edge when its
  controls fade (needs confirmation on Windows).
- Ten vitest suites that had drifted behind the code pass again.

## [0.7.0] - 2026-10-13

Calls and breakout rooms hold up through what happens in every conference:
the host hangs up, drops or reloads, seats drop or reload, rooms close,
tabs run stale code. Designed against twelve conference scenarios and
verified live on a local relay + LiveKit stack with scripted browsers, plus
a user-level test drive. The host rules need the groups relay at pyramid
`edufeed-v1.20` or later (deployed on groups.edufeed.org).

### Added

- A toast "Eine neue Version von Edufeed ist verfügbar" with "Neu laden"
  once a deploy lands (SvelteKit version polling every five minutes),
  held back while a call is live; the version reported in error reports
  carries the commit.
- After a reload the channel page offers "Zurück in den Anruf" for ten
  minutes while someone is still in the call; a connection lost inside a
  breakout room offers "Zurück in den Raum" and "Zum Hauptraum".
- The breakout banner has "Im Hauptraum bleiben"; a chip "Breakout-Räume
  (N)" brings it back. Escape closes the rooms dialog.
- Whoever inherits the host seat runs the breakout session (panel, moves,
  end); a seat in the main room follows the channel's rooms on the relay
  itself, so a lost data message no longer hides a session.

### Changed

- Host role (relay): a host who drops keeps the seat for 120 seconds, a
  deliberate hang-up hands over after 15 seconds, a host visiting a
  breakout room stays host, a returning former host becomes co-host.
  Breakout rooms end with the call instead of surviving into the next one.
- The breakout panel and banner count who is live in a room, not the
  roster (the relay seats the session's creator on every roster); a seat
  that left is shown as "nicht im Raum".
- "Zurück zum Hauptraum" sticks: a seat back on its own is not treated as
  a late joiner and re-assigned; neither is a seat with a role.
- Guests: the host re-sends the session state to guest seats every
  15 seconds and guests check the rooms' tombstones every 20 seconds, so
  a guest no longer keeps last session's "Raum 1" beside the new one.

### Fixed

- Joining a call in Firefox as a guest crashed the page
  (`each_key_duplicate`): the device pickers keyed by `deviceId`, and
  Firefox lists several devices with an empty id before a permission is
  granted.
- A failed switch into a breakout room left the seat on the error screen
  outside every room.
- Rooms the relay had deleted stayed listed and "Beitreten" ended in a
  generic error: the relay now broadcasts a deleted room's tombstone and
  9008 on both endpoints and answers reads for it, the client re-checks
  the rooms before joining and after every return, a 404 says "Diesen
  Raum gibt es nicht mehr.", and the relay's "doesn't exist" refusal
  drops the room.
- A private channel's presence and rooms were withheld from a freshly
  reloaded tab until it had authenticated; the watches now reopen once
  the connection is authenticated, and after a relay outage with backoff.
- A seat that had opened a breakout room (that room's own host seat) took
  the whole session over on its way back to the main room.
- A host back from a reload was pulled into a room by the roster rule
  before taking the session over; a host entering a room auto-assigned
  everyone already in the main room.
- A breakout room closing wiped the reload note, so the way back was gone.

## [0.6.0] - 2026-10-12

The call stage as a "Bühne", the verified address explained, and breakout
rooms that work for late joiners. The breakout changes need the groups
relay at pyramid `edufeed-v1.19` or later (deployed on groups.edufeed.org).

### Added

- The in-call UI is one room in the page's colors with the chrome floating
  over it: a title pill with the way back, duration and role; status pills;
  a dock along the bottom with one red leave button; one drawer beside the
  tiles for participants or chat. Title row and dock step back after a few
  seconds without input. On a narrow stage the device menus move from the
  dock's chevrons into "Mehr". The participants drawer is as wide as the
  chat column, so switching between them does not move the tiles, and the
  dock keeps clear of the drawer.
- The verified address is explained: an info card on the "Verifiziert"
  chip, an "Adresse" step in the signup, and a NIP-05 address
  (`name@edufeed.org`) works in the people search and as `/p/<address>`.
  Wiki hash deep links land on their heading.
- Breakout rooms: a late joiner of the main room sees the running rooms
  and walks into one by themselves (the relay seats members of the channel
  on their own join request), and a host sitting in a room sees who
  arrived in the main room — a toast with the name, a "N im Hauptraum"
  pill with "Hierher holen", and the smallest room when "Nachzügler
  automatisch verteilen" is on. A roster that names a seat is its
  assignment, so the host seats people from any room through the relay.
- A new breakout setting, "Teilnehmende sehen die Räume und können selbst
  beitreten": unchecked, participants only learn that a session runs and
  the host assigns them.

### Changed

- Vocabulary publishing moved to the edufeed/vocabs repository.
- In the chat, the actions on one's own messages sit left of the
  timestamp, which stays flush with the bubble.

### Fixed

- Breakout: a member who came in through the invite link follows the
  rosters again, microphone, camera and the call chat survive the way back
  to the main room, and (with relay `edufeed-v1.17`) the host joining a
  room no longer ends the guests' session. "Zurück zum Hauptraum" gives the
  room seat up, so the host can bring the person somewhere else afterwards.
- Resource forms keep a stored concept value that is outside the picker's
  scheme when editing, and no longer mistake "Kunst: Malen"-style labels
  for canonical ids.
- The chat composer puts the caret on the text line and shows the
  placeholder again after deleting everything.
- The remaining findings of the v0.3.2..v0.5.0 code review (a labels
  module, a stray semicolon, starting-flag tokens, memoised chat parsing).

## [0.5.1] - 2026-10-09

Patch release with the fixes from a code review of everything that landed
between v0.3.2 and v0.5.0.

### Fixed

- A breakout deadline no longer restarts its countdown timer every second:
  the effect that drives it depended on the state it wrote, so each tick
  tore the interval down and set it up again.
- Moving a participant into or out of a breakout room now reports a relay
  refusal as a toast with the reason, instead of failing silently with the
  person left where they were.
- Learning resources without a labelled resource type no longer break the
  server-side link preview when the event carries a malformed tag.
- A Bible reference whose verse list opens with a range ("Mt 5,3-12.14")
  now links to die-bibel.de like the other Loccum forms.

## [0.5.0] - 2026-10-08

### Added

- **Breakout rooms for channel calls.** A host or co-host opens 2 to 8
  rooms from the participant panel, assigns people at random or by hand,
  sets an optional deadline and sends everyone there; "Alle zurückholen"
  brings them back. People are moved between rooms from the host panel,
  late joiners are distributed automatically or see a banner with the
  rooms, guests take part with their guest link, and a co-host who inherits
  the host seat takes the session over. Rooms are ephemeral NIP-29 groups
  that the relay cleans up on its own (see `docs/nips/nip29-ephemeral-groups.md`);
  the groups relay must run pyramid `edufeed-v1.16` or newer.
- **Broadcasts to all rooms.** "Nachricht an alle Räume" from the host
  panel, automatic countdowns at 5, 2 and 1 minutes before the deadline,
  and a heads-up before the rooms are closed; shown as a toast and a line
  in each room's call chat.
- **Paste and drop files into every chat composer.** Images and files from
  the clipboard or dropped onto the composer are uploaded and attached.
- **User guide links** from the account menu, Termi and the landing footer.

### Changed

- The side column of a call has two tabs, Teilnehmende and Breakout-Räume,
  so role changes and mutes stay reachable while rooms are open.
- The breakout deadline is a dropdown: with a limit it offers +5, +10, +15
  minutes and "Zeitlimit entfernen", without one "In 5/10/15 Min beenden"
  and a custom duration.
- The chat composer field stretches to the full width of the input bar.

### Fixed

- Communities without a displayable profile no longer show as "Unknown" in
  the landing page carousel.
- A failed meeting deletion says why (the relay's reason); together with
  pyramid `edufeed-v1.16`, meetings older than two hours can be deleted
  again.
- The guest call page shows the channel name instead of a raw group id,
  also while switching into a breakout room and back.
- The call stage's header buttons no longer overflow into the chat column
  at medium widths.

### Relay (pyramid fork, deployed to groups.edufeed.org)

- `edufeed-v1.12` ephemeral groups with relay-side deletion and kind 20002
  call broadcasts; `edufeed-v1.13` a channel's call pass is valid in its
  breakout rooms; `edufeed-v1.14` breakout rooms belong to their
  community endpoint; `edufeed-v1.15` rooms survive being briefly empty,
  tombstones for relay-side deletions, a working groups logger;
  `edufeed-v1.16` addressable events escape the two-hour deletion rule.

## [0.4.0] - 2026-10-08

### Added

- **Pre-join lobby for calls.** Before joining a channel call, members and
  guests see a mirrored self-preview with a microphone level meter, pick
  camera, microphone and speaker, choose whether to start with camera or mic
  on, and set the background effect (none, blur, presets or a stored custom
  image). The choices are remembered per device; the call token is only
  requested on "Beitreten".
- **Participant list in the call.** A "Teilnehmende (N)" button opens a list
  of everyone in the call with mic, camera, hand, guest and listen-only state
  and the per-person actions (pin, volume); beside the tiles on a wide stage,
  in their place on a phone.
- **Call layouts.** An "Ansicht" picker with Raster, Fokus (one spotlight and
  a strip), Nebeneinander (two spotlights, e.g. two screen shares) and
  Sprecher (follows the active speaker); full screen on camera tiles; a tile
  cap of 9, 16 or 25 per page with a pager, tiles off the current page render
  no video. Remembered per device.
- **Host and co-host roles.** The person who scheduled or started the call is
  the host; co-hosts come from the meeting's participant role or are
  promoted in the participant list. Hosts and co-hosts can mute, stop the
  camera or screen share of, and remove a participant through a relay
  endpoint; badges show the roles. Needs the groups relay at edufeed-v1.11.
- **Share tab or system sound with a screen share** ("Ton teilen" in the
  screen-share menu, off by default); browsers that deliver no audio get a
  hint instead of an error.
- **Call chat:** emoji picker with `:shortcode:` autocomplete and the user's
  custom emoji packs, reply-to with a quote, @mentions of call participants
  (with a count badge and a toast while the chat is hidden), private 1:1
  messages ("An: <Name>"), and file sharing through LiveKit byte streams —
  files go peer to peer, are never stored on a server and vanish with the
  call. A close button in the panel, Escape closes an empty composer. The
  composer now has its own full-width row with the tools below it.
- **Edit scheduled channel meetings** (author only). The guest link keeps
  working after a reschedule, the channel gets a "Termin verschoben" notice
  and invitees a DM, and the .ics carries SEQUENCE and LAST-MODIFIED so a
  re-import replaces the old entry.
- **Guest links in channels whose calls are off.** Scheduling a meeting there
  switches calls on first; members are told an admin has to enable calls.
- **In-app issue reporting.** "Feedback & Fehler melden" in the account menu
  and a "Fehler melden" button on the render error card file a public NIP-34
  issue against the edufeed-app repository with route, version, user agent
  and the error prefilled (logged-in users).
- **Invite QR code and link** for communities: the membership pane shows the
  join link with a QR after minting a code, open communities get a "Community
  teilen" card in settings, and a logged-out visitor with a join link is asked
  to sign in and lands in the prefilled join dialog.
- **Follow and unfollow from the profile hover card.**
- **NIP-92 `imeta` tags for images in articles** (URL, type, hash, dimensions,
  alt); the reader uses dimensions and alt text.
- **Content type chips in the community feed** and **clickable links with
  previews and an unread dot in the call chat**.
- **Calendar form:** the end time follows the start time.
- Draft spec for opt-in online presence in NIP-29 groups (`docs/nips`).

### Changed

- The camera button shows a struck-through icon while the camera is off.
- "Aus meiner Liste ausblenden" sits in its own section directly above
  "Kanal verlassen" in the channel menu.
- Declining a join request now publishes a deletion on the group relay, so
  the request no longer reappears on other devices or for other admins
  ("Ablehnen").
- The channel wizard's people picker searches profiles and admits an outsider
  to the community first, so people outside the community can be invited into
  a channel.
- Calmer event card meta and attendee line in the calendar.

### Fixed

- A logged-in channel member who opens a guest link joins as a member and
  gets the member leave dialog.
- Creating a moderated community no longer fails for a creator without a
  cached profile (the e2e specs for it run again).
- Learning resources with several resource types show all of them on cards,
  detail pages, link previews and embeds.
- In the resource wizard, the AI keyword badge no longer offers a no-op merge
  once the user holds every suggested keyword; the preview shows every
  keyword and keeps a stable cover colour.
- Bible references are linked in every publication, not just the first.
- Calendar edits keep tags the form does not manage.
- Wiki articles with Djot autolinks render instead of falling back to raw
  text.
- Received call files never trust the sender's MIME type: only raster images
  are previewed, everything else is an opaque download.

### Infrastructure

- CI reuses the published `:sha-<sha>` image for a release tag instead of
  rebuilding the identical commit.

## [0.3.4] - 2026-10-07

### Fixed

- **Actions after switching accounts used the previous account's lists.**
  Joining a single community right after switching to another account
  republished the previous account's whole communities list under the new
  account's key, and the new account's own list was lost. Following people,
  bookmarks and mutes were affected the same way. Actions now always read the
  lists of the account that signs them. (Until this fix is deployed, reload
  the page after switching accounts.)

## [0.3.3] - 2026-10-05

### Added

- **Event attributes for educational events.** The event form gets
  registration required (yes/no), cost (free, or an amount and currency),
  format (Präsenz / Online / Hybrid) and Bildungsstufe (the KIM
  educational-level vocabulary). They are shown as badges on the event,
  using the tags the Edufeed working group agreed on (`registrationRequired`,
  `price`, `eventAttendanceMode`, `educationalLevel:*`). Online events get
  an "Online-Ort" location field and no map.
- **Hashtags on events.** Events can be tagged in the create and edit form.
- **Event website link.** The first link of an event is shown as a
  "Zur Veranstaltungsseite" button next to date and time; further links stay
  under "Weitere Links".
- **Filters in community calendars.** Search, tag and people filters now
  work in a community's calendar too.
- **"Board erstellen".** The Boards tab and community boards link to the
  Kanban editor to create a new board.
- **Camera backgrounds in calls.** Blur, three built-in images or your own
  image, processed in your browser; the choice is remembered per device.
- Participants can have the role "Besucher:in" (attendee); roles are shown
  translated on the event page.

### Changed

- The "Personen" tab on Discover comes right after "Alle", and its cards show
  the NIP-05 address and a short bio.
- Calendar lists of a person, a calendar or a community open on "Alle"
  (upcoming and past) instead of one month.
- A new event ends on the day it starts, and its end date follows the start
  date until changed by hand.
- The RSVP section is called "Teilnahme anzeigen" and says that it is not a
  registration with the organizer.
- Learning resources: a creator linked to a Nostr profile always shows the
  profile's name; "Ohne Profil-Verknüpfung, nur Name" lets you enter a
  different name instead.

### Fixed

- Editing an event no longer deletes its hashtags.
- "Bearbeiten" in the event preview opens the edit form instead of seemingly
  doing nothing.
- The list and map buttons of a community calendar no longer jump to the
  community's home page, and the calendar no longer always opens as a grid.

## [0.3.2] - 2026-10-05

### Fixed

- Hovering a sender in the call chat opens their profile card next to the
  name again, instead of in the top-left corner of the window.

## [0.3.1] - 2026-10-05

### Added

- **Connection status.** While something is wrong, a small amber or red dot
  appears on the avatar (on phones: on the menu button). The account menu's
  new "Verbindung" entry opens a window with the internet state, a signing
  app that keeps the app waiting, and every one of the app's own servers
  with its state and what it serves. Logged out, a dot next to "Login"
  opens it; on mobile community pages a quiet one-line strip does. Public
  relays from other people's relay lists are not checked.
- **Help with slow remote signing.** A bunker signature still pending after
  8 seconds shows a hint to open the signing app; on phones it mentions
  energy saver mode, which holds these requests back. A signer that never
  answers now ends in an explained error instead of a generic one.

### Changed

- Untitled call guest links are listed as "Einladungslink · erstellt
  14:32" instead of a bare time.

### Fixed

- Starting a call with a bunker could sit on "Zugang wird angefragt…"
  for 90 seconds with no way out. The request now has a Cancel button and
  gives up after 45 seconds (a later signature would be refused by the
  relay anyway).

## [0.3.0] - 2026-10-03

### Added

- **Guest links for channel calls.** Anyone in a call can create a link
  (`/call/…#code`) that lets a person without an account join that one
  call under a name of their choice — never as a channel member. Links can
  be named, expire on their own and can be revoked from the invite dialog.
  Guests get the call chat, a "Gast" badge and
  clear "link no longer valid", "removed" and "call ended" pages. Needs
  pyramid edufeed-v1.9 or newer on the groups relay.
- **Scheduled meetings in channels.** "Termin planen" in a channel's ⋯ menu
  creates a meeting (NIP-52, kept on the group relay only), optionally with
  a guest link valid from 15 minutes before the start, and invites people
  by DM (only non-members get the guest link). The channel shows a meeting
  card and an upcoming bar, both with .ics download; the guest page counts
  down and becomes joinable on its own; the community calendar lists the
  meetings of its channels. Private-channel meetings never reach the
  personal calendar, feeds or the local cache.
- **In-call polish.** An ephemeral call chat (late joiners see earlier
  messages, downloadable as .txt), raised hands ordered by when they went
  up with the order on the ✋ pill, custom emoji reactions via the full
  emoji picker, tiles you can rearrange by drag or Alt+arrow, a running-call
  pill on channel cards and in the sidebar that joins in one click,
  confirmations before switching or leaving a call, and a call dock that
  sits in the page instead of floating over content.
- **Agents page** (behind `AGENTS_ENABLED`). Pair the Edufeed desktop
  companion over NIP-46, edit an agent's persona and record (kinds
  30175/30177), and see an "Agent" badge and presence in group chat.

### Changed

- **Channel navigation.** A breadcrumb leads back to the channel list, one
  channel list looks the same at every width (with "Allgemein" first),
  "Kanal verlassen" sits in the ⋯ menu behind a confirmation, and the
  community header shows members and followers clearly.
- **Calls:** non-members of an open channel can listen to a running call
  but not start one.
- **`/api/enrich` talks to nope-mcp** (formerly amb-mcp) and reads
  `NOPE_MCP_*` variables; the old `AMB_MCP_*` names still work.

### Fixed

- Community pages (`/c/…`) mount once instead of once per breakpoint, so a
  single click (e.g. Follow) no longer publishes twice.
- The community list is never rebuilt from an empty answer: when relays stay
  silent, joining or leaving says the list is unavailable instead of
  overwriting it.
- Join requests held by another of your accounts offer an account switch
  instead of a read that cannot succeed.
- A DM you send outside the composer (such as a meeting invitation) no
  longer shows up as unread or as a message request.
- Weekday and month names in the calendar follow the app language.

### Deprecated

- **`CALENDAR_LOCALE` is ignored.** Calendar weekday and month names now
  follow the app language (German UI: "Mo Di …", "Oktober"; English UI:
  "Mon Tue …", "October") instead of a deployment-wide locale. Deployments
  that still set the variable keep working; it can be removed.

## [0.2.0] - 2026-09-29

### Added

- **Calls live in group channels.** Live audio/video follows the NIP-29 AV
  spec: a channel with calls switched on gets a call button in its header,
  the relay (groups.edufeed.org) hands out the LiveKit token and publishes
  who is in the call (kind 39004). Admins can switch calls on for a channel
  with one click. The call keeps running while you move around the app — a
  small dock brings you back — and it offers raised hands, reactions,
  per-person volume, remembered devices, join/leave sounds and readable
  camera/microphone errors. On wide screens the chat opens beside the call,
  and in Chrome/Edge the call can move into its own always-on-top window.
- **@mentions everywhere.** Typing `@` in notes, comments, forum threads,
  articles, wiki pages, community chat, group chat and DMs opens a people
  picker; the pick shows as an @Name chip, is stored as a `nostr:npub…`
  reference, p-tags the person (except in DMs) and reaches their inbox.
  Rendered text shows @Name for mentions.
- **The full emoji set.** All Unicode emojis with search in the interface
  language (German keywords work alongside `:shortcodes`), skin tones, a
  "Zuletzt verwendet" row and country flags on Windows via a self-hosted
  flag font. The imprint page lists the third-party credits and licences.
- **Configurable Discover tabs.** `DISCOVER_CONTENT_TYPES` chooses which
  content types /discover offers; the "All" tab appears when at least two
  feed types are enabled.
- **New groups get UUID ids,** so Buzz clients can address them.
- **Metadata forms guide** (`docs/guides/metadata-forms.md`) documenting forms
  as Nostr events for outside review.

### Changed

- **Profile search finds new edufeed accounts.** The default profile search
  relays are Brainstorm plus `wss://amb-relay.edufeed.org`, and search reads
  NIP-50 extensions from both NIP-11 spellings; lens-gated search relays get
  `include:spam` when no observer is configured.
- **Channel header buttons** use the regular button size and the settings
  icon.

### Removed

- **Communikey Meet** (kind 30312/10312 rooms and the operator token proxy) —
  calls now live in NIP-29 channels.

### Fixed

- **Lists:** adding people searches beyond your follows, and list pages no
  longer crash with `state_unsafe_mutation`.
- **Discover search:** Enter searches the typed text instead of picking the
  first suggested profile.

## [0.1.9] - 2026-09-28

### Fixed

- **Profiles can be set up from scratch.** Saving the profile editor failed
  with "Unable to find profile metadata" for accounts that had never
  published a profile (kind 0) — including the ones Termi's "set up your
  profile" hint sends there. The editor now creates the profile in that case,
  and still refuses to overwrite one that turns up on a relay meanwhile.

## [0.1.8] - 2026-09-22

### Added

- **Group invites arrive as a card.** A NIP-29 group invite sent as a DM is
  rendered as an invite card with a "Beitreten" button that keeps the join
  link (and its invite code) intact, plus a copyable `naddr` for other
  clients. Invite conversations count as known senders, so they show in the
  main DM list with an unread badge instead of being shelved in the
  "Anfragen" folder. Inviting someone by DM uses the same contact search as
  adding a member directly (profile search, pasted npubs, roster excluded).

### Fixed

- **Cached content is refreshed and deletions stick.** The persistent event
  cache never asked a relay again once it held a profile, community
  definition, article, resource or calendar event, and it never learned
  about deletions by other authors. Cached replaceable events are now
  revalidated once per session (instant paint from the cache, newer version
  from the relays), and network deletions are mirrored into the cache. This
  also closes a moderation gap: the dashboard community feed could keep
  gating against an outdated community definition and show calendar items
  from authors who are not on a moderated community's roster.
- **Community owners can moderate the roster.** Adding, removing and
  inviting members from the community's members surfaces was signed by the
  active account, which the groups relay refuses unless that account is a
  group admin. The key-holding owner now signs these actions as the
  community key; the invite DM itself still comes from the active account.

## [0.1.7] - 2026-09-22

### Added

- **Browser notifications for DMs and inbox items.** One per-device opt-in on
  `/settings` ("Notifications") asks for the browser permission and then
  fires an OS toast for a new DM from a known sender and for new inbox items
  (reactions, comments, replies, mentions, waves, RSVPs, poll votes, form
  responses, group adds). Toasts name the sender and what happened, never the
  content; a click focuses the app on the conversation or the inbox. Concord
  private channels use the same opt-in and the same suppression rules
  (nothing while the target surface is visible, 30 s throttle). The inbox now
  keeps a standing relay subscription, so the bell badge updates live instead
  of on the next reload.
- **NIP-05 handle grants are announced.** An approved `@edufeed.org` address
  shows up as a pinned "Deine Adresse ist fertig" row in the bell dropdown,
  on `/inbox` and on the dashboard inbox card, counts on the bell, and can be
  activated with one click. After activation a short modal explains what the
  address enables. Previously the grant was only visible inside the Termi
  assistant.
- **Welcome DM after a handle grant speaks the applicant's language.** The
  application stores the applicant's UI locale, the approval DM is rendered
  in that locale (falling back to the deployment's base locale, never the
  admin's), and the text introduces who is writing and on behalf of whom.
  Configured membership admins carry an "Official" badge wherever a DM sender
  is shown.
- **People search on Discover.** A "Personen" tab searches profiles (own
  follows, locally known profiles, then a NIP-50 relay search), ranked by
  NIP-85 web-of-trust scores with an "im Vertrauensnetz" badge. The navbar
  search icon lands there.
- **Calendar participants.** The "Mitwirkende" field accepts plain names for
  people without an npub (stored as an app-specific `participant` tag with the
  NIP-52 slot layout) and searches non-followed profiles on the configured
  search relays, ranked by web of trust. New config: `PROFILE_SEARCH_RELAYS`
  (default Brainstorm's WoT search relay), `PROFILE_SEARCH_OBSERVER`,
  `TRUST_ASSERTION_RELAYS`, `TRUST_ASSERTION_PROVIDERS`.
- **Community keys on the profile page.** `/p/<npub>` of a community key
  shows a "Community" chip next to the name and an "Open community" button
  that leads to `/c/<npub>`. In the other direction, the community name and
  avatar in the community hero open a profile hover card and link to the
  key's profile page.
- **`stil` deployment theme reworked for the editorial design.** The theme
  now restates every editorial alias (hero, band, accent slots, display and
  script fonts) with transferkiosk.net's palette and self-hosted Open Sans,
  so THEME_DEFAULT_LIGHT=stil deployments follow the new layout instead of
  the pre-redesign look. A drift test fails when a new alias lands on `:root`
  without a `stil` counterpart.

### Fixed

- **"Mark all as read" in the inbox sticks.** The read marker (kind 30078)
  was written to the author's write relays and read back from the lookup
  relays, had no local copy, could be wiped by one undecryptable emission,
  and was dropped on re-init. It is now mirrored in localStorage, published
  to both relay sets, merged so nothing moves backwards, and (follow-up) its
  value lives in the event's `created_at` with a constant content, so it
  needs no encryption and is published at most every 10 minutes per pubkey.
  Bell clicks no longer raise signer prompts.
- **`nostr:` mentions in a DM body no longer become conversation
  participants.** The kind-1 content pipeline p-tagged every pubkey behind a
  `nostr:` pointer, including the author of an naddr, so a group invite
  turned the groups relay's own identity into a third participant (and sent
  it a gift-wrap copy). New DMs now carry exactly the named recipients.
- **Upcoming-event rails show one row per appointment**, and all-day events
  (kind 31922) no longer show a fabricated clock time. A publisher that flips
  an appointment between kind 31922 and 31923 under the same d-tag produced
  duplicates; the rails now collapse them.

### Removed

- **The kind 30382 community migration modal.** The one-off bridge to the
  kind 30000 follow set has done its job. Its "done" flag was keyed by
  `APP_NAME`, so every whitelabel deployment re-asked every user, and "Skip"
  wrote nothing. The service, modal, messages and the per-login relay queries
  are gone; existing migration flags stay on the relays unread.

## [0.1.6] - 2026-09-19

### Fixed

- **Profile metadata reaches other clients again.** A kind 0 written here went
  only to the author's NIP-65 write relays, so a profile could end up on a
  single relay — invisible to every other client, which then showed its own
  placeholder, and a name retyped there overwrote the fields set in Edufeed.
  Identity events (kinds 0, 3, 10002, 10050, 10063) now also go to the
  configured profile indexers, relay-list indexers and fallback relays, as
  NIP-65 asks and as other clients do. Once per session the app additionally
  re-publishes the account's own kind 0 and kind 10002 to those relays, which
  heals profiles that are already stranded (nothing is signed again, so it
  works for read-only logins too).
- **Profile page naming:** `display_name` is preferred over `name` (NIP-24),
  and a profile without either now shows its shortened npub instead of the
  hardcoded "Anonymous User", which read like a real name in other clients.

## [0.1.5] - 2026-09-18

### Added

- **Direct messages**
  - NIP-17 encrypted file messages (kind 15) are decrypted and rendered:
    images inline, everything else as a download card. Previously the app
    only ever read kind 14 inside a gift wrap and dropped the rest silently,
    so files other clients showed were invisible here.
  - Private reactions (kind 7 inside a gift wrap) appear as badges on the
    message they target, custom emoji included.
  - A file message now shows readable preview text in the conversation list
    and the inbox dropdown instead of a raw Blossom URL.
- **Chat input:** typing `:` opens an emoji autocomplete covering the
  standard set plus the user's own custom emojis (kind 10030 and its packs).
  Arrow keys and Tab move through it, Enter inserts, and a custom emoji shows
  as its image inline in the composer. Available in DMs and in community
  group chats.
- **Licensing**
  - AI provenance and training tags on kind 1063 aligned with the twillo
    model, including the EU marking in the image license overlay.
  - A readable license info card on hover, replacing the old tooltip.
- **Community:** reworked create-community wizard, with profile search for
  picking members.
- **Forms**
  - A DOI field type with Crossref auto-fetch, and DOI prefill on the
    publication page (title, licence, URL and PDF).
  - Form preview, per-field descriptions and optional fields.

### Fixed

- **Direct messages**
  - Messages could disappear in two separate ways, both silent. A gift wrap
    that threw once during unlock was blacklisted in localStorage and never
    retried, and a gift wrap whose seal had been restored from cache but
    never opened was treated as done and never reached the signer. Both are
    fixed, and unlock failures now surface a retry prompt instead of hiding
    the message.
  - Custom emojis render in NIP-17 DMs.
- **Groups**
  - Admins are no longer asked to re-sign the same kind-9000 roster
    reconciles on every visit; refusals are remembered.
  - The community rail no longer loops on a NIP-11 race.
  - Kind-39000 channel metadata is pinned to the relay it came from.
- **Community:** the section access gate now also applies to the calendar and
  to discover, which were reading ungated.
- **Comments:** kind-1111 replies whose parent is a kind-1 note thread
  correctly.
- **Lists:** the Lists tab no longer dies with `state_unsafe_mutation`.
- **Discover:** NIP-50 search results are merged by per-relay rank, with a
  relevance sort.
- **Rail:** a drop landing in the gap between two icons is accepted instead
  of being ignored.
- **Auth:** the login modal closes after switching accounts.
- **AMB:** a cover image hash is recovered from its Blossom URL.
- **Layout:** the community sidebar keeps its registration across navigation.
- **Cards:** adaptive cover frames stop cropping square and portrait images.
- **Moderation:** Unicode lookalikes are folded before muted-word matching,
  closing a homoglyph bypass.
- **Membership:** wished NIP-05 handles are normalised to lowercase.
- **Highlights:** a highlight spanning a line break matches again.

### Changed

- `CLAUDE.md` trimmed of content derivable from the code, with task-specific
  material moved into skills.

## [0.1.4] - 2026-09-09

### Added

- **Groups / NIP-29 rooms**
  - Polls in group rooms (NIP-88, wire-compatible with Armada), and the poll
    card layout is now shared between community feeds, group rooms and
    Concord channels, including a "Change vote" action.
  - File upload in room chat: files go to the user's Blossom server, images
    render inline, other files as a download card (Armada-compatible `imeta`).
  - Deep links to a specific room (`?channel=`) and to a specific message
    (`?message=`).
  - Admins can delete chat messages (kind 9005); deletions performed in other
    clients are honoured too.
  - Hidden (unlisted) rooms in the channel creation wizard, with their own
    rail badge.
  - "Remove from my list" / "Add to my list" for groups that only surface
    through the personal kind-10009 list.
  - Termi hint alerts admins to pending join requests, with a Review action.
  - A notice tells people when they were added to a group.
  - The channel app picker shows only the curated apps.
- **Community:** Members and Manage Members consolidated into one section
  with inline per-row admin actions (make/remove publisher or admin, assign
  role, remove).
- **Calendar:** selected filters are encoded as URL parameters, so a filtered
  calendar view can be shared.
- **Learning resources:** a ready-made TULLU attribution (Titel, Urheber,
  Lizenz, Link, Ursprungsort) with copy action on every licensed resource.
- **Image licensing:** an "AI involvement" choice in the license modal stores
  an `ai` tag (`generated` / `modified`) on the kind-1063 attestation, and the
  EU "AI" mark is shown wherever the image appears.
- **Moderation:** NIP-51 private mute entries are honoured, deployments can
  ship instance-wide muted words on top of the user's mute list, and the
  instance spam filter is a user choice.
- **Docs:** a guide on publishing to a NIP-29 group (`docs/guides/`).

### Fixed

- **Publishing:** a persistent outbox (IndexedDB) keeps signed events until a
  relay acknowledges them and replays them on the next boot or when the
  browser comes back online, so a closed tab or stalled signer no longer
  loses an event silently. Failed publishes report that they will be retried.
- **Accounts:** switching accounts or logging out flushes the session state,
  so member-only content cannot bleed across accounts.
- **Groups:** publishers were wrongly granted the admin role on channels
  (write side) and shown admin UI (read side); both now key off moderation
  roles only, and the grants the bug wrote are reverted.
- **Groups:** duplicate join requests from the same user are consolidated
  into one row; accepting grants every requested channel at once.
- **Groups:** deleted NIP-29 channels are hidden instead of listed as
  "[deleted]".
- **Community:** content sections sort by share date instead of the original
  event timestamp, so reposts no longer sink to the bottom.
- **Community:** a signed-out visit no longer sticks to a stale community
  definition; lookup relays are resolved per request.
- **License labels:** CC deed URLs (`.../deed.de`) rendered as "CC BY 4.0 DEE".
- **Editors:** code blocks in every prose surface (editor previews, calendar
  descriptions, threads, resource descriptions) had an ink-on-ink background.
- **Channels:** the create-channel dialogs autofocus the name field and get
  consistent spacing.

### Performance

- The root layout lazy-loads the global modals, sidebars and the Termi
  assistant. A first visit to `/` preloads 119 chunks instead of 290
  (0.87 MB instead of 2.5 MB of JS before hydration).
- Modulepreload hints moved from a ~20 KB `Link` response header into the HTML
  head; the Docker health check and CI smoke probe run at Node's default
  header limit again.
- Paraglide 2.16 → 2.25: tree-shakeable message modules and a single inlang
  compile per build.

### Changed

- `.env.example`: `AMB_RELAYS` defaults to `wss://amb-relay.edufeed.org`
  instead of a localhost relay, so a fresh clone gets a working educational
  search.

## [0.1.3] - 2026-09-02

First canonical release, cut after the move to a main-based release workflow
(2026-08-31). The three earlier tags each lack a piece of the CI/deploy fix
stack and cannot ship themselves through CI.

- Groups (NIP-29): role management, creation explainers, favourite channels,
  join-request handling.
- Pads: full-height layout with deep links.
- Bookmarks: editing and document page references.
- Relay input normalising; calendar date, deletion and ICS fixes.
- DM spam shelved off all notification surfaces.
- Learning resources: multiple learning resource types; images in the no-URL
  uploader.
- CI/deploy: 6144 MB build heap cap, health probes tolerant of the large
  modulepreload `Link` header, 400 MB chown layer removed from the image.

## [0.1.2] - 2026-09-01

- CI: raise the health probes' header limit.

## [0.1.1] - 2026-09-01

- CI: raise the build heap cap to 6144 MB.

## [0.1.0] - 2026-09-01

- First tagged release on `main`.

[0.1.9]: https://git.edufeed.org/edufeed/edufeed-app/compare/v0.1.8...v0.1.9
[0.1.8]: https://git.edufeed.org/edufeed/edufeed-app/compare/v0.1.7...v0.1.8
[0.1.7]: https://git.edufeed.org/edufeed/edufeed-app/compare/v0.1.6...v0.1.7
[0.1.6]: https://git.edufeed.org/edufeed/edufeed-app/compare/v0.1.5...v0.1.6
[0.1.5]: https://git.edufeed.org/edufeed/edufeed-app/compare/v0.1.4...v0.1.5
[0.1.4]: https://git.edufeed.org/edufeed/edufeed-app/compare/v0.1.3...v0.1.4
[0.1.3]: https://git.edufeed.org/edufeed/edufeed-app/compare/v0.1.2...v0.1.3
[0.1.2]: https://git.edufeed.org/edufeed/edufeed-app/compare/v0.1.1...v0.1.2
[0.1.1]: https://git.edufeed.org/edufeed/edufeed-app/compare/v0.1.0...v0.1.1
[0.1.0]: https://git.edufeed.org/edufeed/edufeed-app/releases/tag/v0.1.0
