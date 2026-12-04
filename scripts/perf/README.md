# Performance probes

Measure before and after a performance change. Nothing here runs in CI.

Needs `playwright-core` somewhere on disk and a Chrome binary:

```
export PLAYWRIGHT_MODULES=~/.npm/_npx/<hash>/node_modules/   # dir that contains playwright-core
export CHROME_BIN=$(which google-chrome)
```

| Script          | What it answers                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `measure.mjs`   | Per route, cold and warm: every relay socket and REQ (first event, EOSE, CLOSED, NOTICE), long tasks, long animation frames, FCP/LCP |
| `summarize.mjs` | One block per run from `measure.mjs` output (`-c` only problem relays, `-v` every REQ and slow frame)                                |
| `reqs.mjs`      | The REQs of one run grouped by filter shape: finds N+1 lookups and repeats                                                           |
| `prof.mjs`      | Hottest functions of a `.cpuprofile` (self time, then inclusive)                                                                     |
| `limit.mjs`     | How many concurrent subscriptions a relay takes on one connection and what it does with the rest                                     |

```
# anonymous, production
node scripts/perf/measure.mjs https://edufeed.org anon out.json / /discover /calendar
node scripts/perf/summarize.mjs out.json -c
node scripts/perf/reqs.mjs out.json 'cold /discover'

# logged in: key and pubkey are read from files, never from argv
PERF_KEY_FILE=… PERF_PUBKEY_FILE=… node scripts/perf/measure.mjs https://edufeed.org login out.json /c

# function names: profile an unminified local build with a 4x slower CPU
pnpm vite build --minify false && node build/index.js &
PROFILE=1 CPU=4 node scripts/perf/measure.mjs http://localhost:3000 anon out.json /discover
node scripts/perf/prof.mjs "out.json.cold_discover.cpuprofile"

node scripts/perf/limit.mjs wss://relay.edufeed.org 60
```

In a real session (your own account, your own data): `localStorage.setItem('perf', '1')`,
reload, reproduce the problem, then `__perf.report()` or `__perf.copy()` in the console
(`src/lib/perf/perf-recorder.js`).
