# Checks every push runs before an image is built (see
# .forgejo/workflows/docker-build.yml): type check, lint, the full test suite.
# Built with `docker buildx build -f ci/test.Dockerfile .`; nothing is kept,
# a failing RUN fails the build. Runs inside BuildKit because CI jobs run
# docker-out-of-docker with a 4 GB memory cap, too little for svelte-check
# over the whole tree and the parallel test run.
FROM node:22-alpine

WORKDIR /app

# Tests read CI to give time limits room on the slower runner (vitest.setup.js).
ENV CI=true

RUN apk add --no-cache git && corepack enable && corepack prepare pnpm@10.28.0 --activate

COPY package.json pnpm-lock.yaml ./
COPY patches/ ./patches/
RUN pnpm install --frozen-lockfile --reporter=append-only

COPY . .

# The log shows what needs action: errors, not the svelte-check warnings
# (774 lines; they stay visible in a local `pnpm check`), and the console
# output of failing tests only (passing tests logged ~4000 lines of expected
# errors). A failure is then near the end of the log.
#
# svelte-check over ~11k files needs more than node's default heap; it peaks
# at ~3.4 GB. The runner VM has 6 GB in all; a 6 GB cap could let the heap
# grow into swap before collecting.
RUN NODE_OPTIONS=--max-old-space-size=4096 pnpm run check --threshold error
RUN pnpm run lint
RUN pnpm test --reporter=dot --silent=passed-only
