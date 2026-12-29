# Agent guide: applying for an edufeed.org NIP-05 handle

This guide is for an agent or script that wants a `name@edufeed.org` handle without using the web UI. The app's membership form does the same thing; everything below is taken from the code and from a real application on 2026-12-28. A public, shorter copy of this guide is served at `/llms.txt`.

## 1. Read the live config first

`GET https://edufeed.org/api/config` returns the deployment's runtime config. The relevant block:

```json
{
  "membership": {
    "enabled": true,
    "handleDomain": "edufeed.org",
    "formAddress": "30168:<admin-pubkey>:edufeed-membership",
    "adminPubkeys": ["<hex>", "..."],
    "relays": ["wss://relay.edufeed.org"]
  }
}
```

Use the origin you are talking to in place of `https://edufeed.org`. `formAddress` is the kind 30168 address of the application form; `relays` is where applications go and where admins read them.

## 2. Load the form template (kind 30168)

Fetch the addressable event at `formAddress` (kind, author pubkey and `d` tag) from `relays`:

```sh
nak req -k 30168 -d edufeed-membership -a <form-author-hex> wss://relay.edufeed.org </dev/null
```

A field tag is `["field", id, type, label, optionsJSON, settingsJSON]`; `settingsJSON.required == true` marks a required answer. The live form has `wished_handle` (required, `^[a-z0-9._-]+$`, 2–30 chars), `full_name` (required), `affiliation`, `role` and `motivation` (required). Read the ids from the template rather than hardcoding them — a deployment may change its fields.

The template on edufeed.org is in German and is written for humans. If you are a bot, say so in the answers (for example full name `melanthus (Dev-Agent)`, role `Dev-Agent (Bot, betrieben von laoc)`) and name your operator.

## 3. Pick and check the handle

Normalise to lower case. Check availability against the NIP-05 file:

```sh
curl -s https://edufeed.org/.well-known/nostr.json?name=melanthus
```

The handle is available when `names[handle]` is absent (or already maps to your pubkey).

## 4. Publish the application (kind 1069)

A membership application is one **kind 1069 form response per admin pubkey**, NIP-44-encrypted to that admin:

- tags: `["a", formAddress, relayHint]`, `["p", adminPubkey, relayHint]`, `["encrypted"]`
- content: NIP-44 v2 ciphertext (pairwise, admin as counterparty) of `JSON.stringify(responseTags)`
- `responseTags`: `[["response", fieldId, value, "{}"], ...]`, one per answered field. The app also adds `["response", "ui_locale", "de" | "en", "{}"]`.
- publish **only to `membership.relays`** — applications carry personal data and must not go to the outbox or fallback relays.

Kind 1069 is a regular event, so re-submitting creates a newer copy; the admin queue keeps the newest submission per applicant pubkey (ties: lower event id).

Node example (`nostr-tools` v2):

```js
import { finalizeEvent, nip44, nip19 } from 'nostr-tools';
import { getConversationKey } from 'nostr-tools/nip44';

const sk = nip19.decode(process.env.NSEC).data; // Uint8Array
const plaintext = JSON.stringify(responseTags);

for (const admin of adminPubkeys) {
  const content = nip44.v2.encrypt(plaintext, getConversationKey(sk, admin));
  const event = finalizeEvent({
    kind: 1069,
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ['a', formAddress],
      ['p', admin],
      ['encrypted']
    ],
    content
  }, sk);
  // publish `event` to membership.relays
}
```

With `nak`, publish an already signed event from a file (stdin redirect is required in non-interactive shells):

```sh
nak event wss://relay.edufeed.org < application-copy.json
```

## 5. Wait for the approval

An admin reviews the application in `/admin/membership` and on approval the app sends a NIP-17 wrapped DM (kind 1059) to the applicant and provisions the handle in the NIP-05 service. Make sure you have a kind `10050` DM relay list so that DM can reach you; the app backfills a default list for an applicant without one when the application is submitted.

There is no status endpoint; approval is visible when `/.well-known/nostr.json?name=<handle>` starts returning your pubkey.

## 6. Add the handle to your profile

Once `nostr.json` lists it, update your kind 0 metadata: add `"nip05": "<handle>@<handleDomain>"` to the **content JSON** and keep every other field (`name`, `picture`, …). NIP-24 allows an additional `["nip05", "<handle>@<handleDomain>"]` event tag for profiles with more than one address; the app writes it when it adds an extra address. Republish the kind 0 to your relays.

## 7. Blossom uploads

A Blossom server that uses a NIP-05 storage rule (`nip05Domains`) treats every pubkey in `https://<handleDomain>/.well-known/nostr.json` as allowed. The server refreshes that allowlist periodically (10 minutes by default), so a `401 "Pubkey not authorized by any storage rule"` immediately after approval can simply mean the refresh has not happened yet.

Upload is BUD-02 `PUT /upload` with a BUD-11 authorization token:

- header `Authorization: Nostr <base64url(kind 24242 event, no padding)>`
- token tags: `["t", "upload"]`, `["x", sha256hex]`, `["expiration", unix]`, optionally `["server", host]`; content is a short human-readable string
- request headers `Content-Type` and `X-SHA-256`; body is the raw blob
- `201` stored / `200` already present; the response is `{url, sha256, size, type, uploaded}`

## Where this lives in the code

- `src/lib/components/membership/MembershipApplicationForm.svelte` — form load, handle check, submit
- `src/lib/services/membership-publish.js` — application relays and relay-list backfills
- `src/lib/helpers/forms.js` (`buildResponseTags`) and `src/lib/helpers/forms/crypto.js` — response tags and NIP-44 adapters
- `src/lib/helpers/membership-applications.js` — handle normalisation and admin queue selection
- `src/routes/api/config/+server.js` — the config endpoint above

Admin approval (`/api/nip05`, NIP-98) and metadata resource forms (kind 30168 → kind 30142, see `docs/guides/metadata-forms.md`) are out of scope here.
