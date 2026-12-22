# Branching and releases

How changes reach dev.edufeed.org and production.

`main` is the only long-lived branch. The old integration branch `dev` was
retired 2026-08-31 (merged into main) — never base new work on it.

- **All work happens on `pr/<slug>` branches off `main`**, developed in
  worktrees and merged via nostr PRs (`ngit`). The `pr/` prefix is what makes
  a push open a PR — see Git Remotes below.
- **Staging tracks main:** every push to `main` builds + smoke-tests the
  Docker image and publishes the `:dev` image tag (plus `:sha-<sha>`), which
  dev.edufeed.org runs. Image tag `:dev` is a staging label, not a branch.
- **Releases are git tags `vX.Y.Z` on main.** Pushing a `v*` tag publishes
  `:vX.Y.Z` and moves `:latest`. Prod deploys are manual Ansible (homelab
  repo) pulling `:latest`, so prod only advances when a release tag is cut.
  `CHANGELOG.md` (Keep a Changelog format) gets a section per release,
  assembled from the merge commits since the previous tag; the release
  commit bumps `package.json` and the changelog together.
- **Release candidates first:** the release commit is tagged `vX.Y.Z-rc.1`
  (any tag with a `-` publishes only its own image tag, never `:latest`),
  dev.edufeed.org is deployed pinned to it (homelab
  `--tags edufeed-app-dev -e edufeed_app_image_tag=vX.Y.Z-rc.N`) and
  tested there. Fixes land on main as normal PRs → `-rc.N+1`; nothing
  unrelated merges while an RC is open. When the RC is good, tag `vX.Y.Z`
  on the SAME commit — CI reuses the RC's `:sha-<sha>` image, so prod runs
  exactly what dev tested.
- **Unfinished features hide behind env feature flags** (e.g.
  `CONCORD_ENABLED`, `MEMBERSHIP_ENABLED`), never behind branches. Merged
  work must always leave main releasable.

CI lives in `.forgejo/workflows/docker-build.yml` (Forgejo Actions only;
GitHub is a passive mirror).

## Exceptions and conventions

- **Hotfixes may skip the RC.** When main is broken in production, merge the
  fix and tag `vX.Y.Z` directly; every other release goes through an RC.
- **The RC commit carries the final version.** `package.json` and the
  CHANGELOG already say `X.Y.Z` on the RC commit, so promoting the RC is
  only a new tag on the same commit — no new commit, no rebuild.
- **Releases are git tags only.** No Nostr release events (kind 30063) are
  published for the app.
- **A pushed commit is not a deployed build.** CI builds and publishes
  images; deploying dev.edufeed.org and production is a separate step.
  Check the image tag that is actually running before judging a bug report.
