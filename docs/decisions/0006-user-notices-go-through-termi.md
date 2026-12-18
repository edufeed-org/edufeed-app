# 0006 Notices and hints are Termi cards, not page banners

## Decision

Every user-facing notice — setup nudges, feature hints, warnings about the
account — is a Termi hint card. No new page banners.

## Why

Banners clutter every page and pile up. Termi gives each hint a badge on its
launcher, actions on the card, a done state and a way to dismiss it.

## How code follows it

Add a hint id to `HINT_IDS` with its status derivation in
`src/lib/stores/assistant-hints.svelte.js` (a per-account dismiss flag if
it should stay dismissed), its copy in the Termi window and both message
catalogs.
