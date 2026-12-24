# Protocol

What edufeed-app sends and expects on Nostr, beyond the merged NIPs.

| File                                                   | Content                                                               |
| ------------------------------------------------------ | --------------------------------------------------------------------- |
| [kinds.md](kinds.md)                                   | Every event kind the app reads or writes, with its spec (generated)   |
| [deviations.md](deviations.md)                         | Where the app knowingly differs from a spec                           |
| [upstream-issues.md](upstream-issues.md)               | Bugs found in applesauce, registry-of-kinds, nak; our workarounds     |
| [communikey-groups.md](communikey-groups.md)           | Communikey community types, roster gating, section access, kind 30223 |
| [nip29-call-passes.md](nip29-call-passes.md)           | NIP-29 AV extension: call passes (kind 9025)                          |
| [nip29-ephemeral-groups.md](nip29-ephemeral-groups.md) | NIP-29 extension: ephemeral groups and call broadcasts (kind 20002)   |
| [nip29-presence.md](nip29-presence.md)                 | NIP-29 extension: online presence (not implemented)                   |
| [kind-30146-handler.md](kind-30146-handler.md)         | NIP-89 handler for learning modules (kind 30146)                      |

Extensions that other clients and publishers need to follow (a NIP addition
too small for a NIP of its own, how an edufeed or NOPE service behaves) are
articles in the [edufeed/wikis](https://git.edufeed.org/edufeed/wikis) repo,
published as kind 30818; `deviations.md` links to them.

## Checking against upstream

The registry `src/lib/protocol/kinds.js` and its test compare our kinds with
a snapshot of [registry-of-kinds](https://github.com/nostr-protocol/registry-of-kinds)
(`src/lib/protocol/upstream-kinds.json`), the list upstream points to. The
NIPs README had a kind table of its own until December 2026; the script
still reads one when a nips checkout is given and has it, and says so when
it does not. To refresh the snapshot, pull a clone of registry-of-kinds and
run:

```sh
node scripts/update-upstream-kinds.mjs <registry-of-kinds dir> [<nips dir>]
pnpm exec vitest run src/lib/__tests__/protocol-kinds.test.js
```

The same run writes `src/lib/protocol/registry-schema.json`, the
registry's schema of the kinds we use. `protocol-schema.test.js` runs the
app's tag builders through `registry-validator.js` (a port of nak's
validator, see [upstream-issues.md](upstream-issues.md)) and fails when a
builder writes a tag the schema rejects. Where the schema contradicts the
NIP, the test allows the error, and fails once it no longer occurs (fixed
upstream: remove the entry). A new builder gets a case there.

After changing `kinds.js`, regenerate the overview:

```sh
node scripts/generate-kinds-doc.mjs
```

A spec text in this folder states its status in its first lines (`draft`,
implemented or not, proposed upstream or not). Keep that line true.
