# Checks every push runs before an image is built (see
# .forgejo/workflows/docker-build.yml): type check, lint, the full test suite.
# Built with `docker buildx build -f ci/test.Dockerfile .`; nothing is kept,
# a failing RUN fails the build. Runs inside BuildKit because CI jobs run
# docker-out-of-docker with a 4 GB memory cap, too little for svelte-check
# over the whole tree and the parallel test run.
FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache git && corepack enable && corepack prepare pnpm@10.28.0 --activate

COPY package.json pnpm-lock.yaml ./
COPY patches/ ./patches/
RUN pnpm install --frozen-lockfile

COPY . .

# svelte-check over ~11k files needs more than node's default heap.
RUN NODE_OPTIONS=--max-old-space-size=6144 pnpm run check
RUN pnpm run lint
RUN pnpm test
