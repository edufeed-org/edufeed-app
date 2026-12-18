# 0004 Data the app derives never goes onto a user-signed event

## Decision

Only data the user entered or confirmed goes onto an event the user signs.
Thumbnails, previews, caches and enrichment the user did not confirm live
in app infrastructure (server endpoints and caches, such as
`/api/pdf-thumbnail`), not in tags.

## Why

A signed event is the user's authored content. App presentation data on it
misrepresents what the user said and travels into other clients, which
interpret it.

## How code follows it

Generated images (such as PDF thumbnails) are served by an endpoint, not
written into the event's `image` tag.
