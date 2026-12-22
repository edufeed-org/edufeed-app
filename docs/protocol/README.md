# Protocol

What edufeed-app sends and expects on Nostr, beyond the merged NIPs.

| File                                                   | Content                                                               |
| ------------------------------------------------------ | --------------------------------------------------------------------- |
| [kinds.md](kinds.md)                                   | Every event kind the app reads or writes, with its spec (generated)   |
| [deviations.md](deviations.md)                         | Where the app knowingly differs from a spec                           |
| [communikey-groups.md](communikey-groups.md)           | Communikey community types, roster gating, section access, kind 30223 |
| [nip29-call-passes.md](nip29-call-passes.md)           | NIP-29 AV extension: call passes (kind 9025)                          |
| [nip29-ephemeral-groups.md](nip29-ephemeral-groups.md) | NIP-29 extension: ephemeral groups and call broadcasts (kind 20002)   |
| [nip29-presence.md](nip29-presence.md)                 | NIP-29 extension: online presence (not implemented)                   |
| [kind-30146-handler.md](kind-30146-handler.md)         | NIP-89 handler for learning modules (kind 30146)                      |

## Checking against upstream

The registry `src/lib/protocol/kinds.js` and its test compare our kinds with
a snapshot of the upstream kind tables (`src/lib/protocol/upstream-kinds.json`).
To refresh the snapshot, pull clones of
[registry-of-kinds](https://github.com/nostr-protocol/registry-of-kinds) and
[nips](https://github.com/nostr-protocol/nips), then run:

```sh
node scripts/update-upstream-kinds.mjs <registry-of-kinds dir> <nips dir>
pnpm exec vitest run src/lib/__tests__/protocol-kinds.test.js
```

After changing `kinds.js`, regenerate the overview:

```sh
node scripts/generate-kinds-doc.mjs
```

A spec text in this folder states its status in its first lines (`draft`,
implemented or not, proposed upstream or not). Keep that line true.
