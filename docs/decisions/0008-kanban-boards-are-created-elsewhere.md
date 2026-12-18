# 0008 The app shows kanban boards but does not create them

## Decision

Kanban boards (kind 30301, NIP-100) and cards are created with external
kanban tools. The app only shows them.

## Why

Board editing is its own product; other NIP-100 clients already do it and
interoperate with the boards shown here.

## How code follows it

Boards do not belong in the authored-content surfaces ("Meine Inhalte",
the create menu). What the app creates is listed in `CONTENT_CREATION`
(`contentCreation.js`) and the create section of `GlobalFAB`.
