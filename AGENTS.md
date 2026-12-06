# Agent rules

## PR size (hard rule)

A PR may change at most **500 lines** (added + deleted) and at most **19 files**.

- Generated and machine-written files don't count: lock files, the generated API schema and client, the generated router tree, migrations and test snapshots. The list is in `.github/pr-size-exempt`.
- CI enforces this (`.github/workflows/pr-size.yml`). Check before opening a PR: `scripts/pr-size.sh origin/<base-branch>`.
- Too big? Split it into smaller PRs, each one reviewable on its own. Stack them only when one really needs the other's code.
- Exemptions are rare. Ask André in the PR and say why it can't be split. Only he adds the `size-exemption` label.

## Keep FEATURES.md up to date

[`FEATURES.md`](FEATURES.md) lists every feature by status: Built, In progress, Planned, Backlog, Ideas, Dropped. Update it in the same PR as the work.

- **Starting a feature**: move it to "In progress" and link the issue or PR.
- **Merging a feature**: move it to "Built" and link the PR.
- **Changing scope**: edit the line so it says what is actually being built.
- **New idea** (from André or spotted while working): add one line under "Ideas". Do not build it.
- **Dropping a feature**: move it to "Dropped" with a short reason.

One line per item. Use [`GLOSSARY.md`](GLOSSARY.md) terms. Never put patient data in it.

## Git hooks

[Lefthook](https://github.com/evilmartians/lefthook) runs fast checks before each commit and push (`lefthook.yml`). CI stays the real gate.

- Don't skip git hooks (`--no-verify`, `-n`, `LEFTHOOK=0`). Fix the failing check instead.
- Run `npm ci` in a Node app before committing to it. Committing backend changes needs nothing (`uv run` creates its env), but pushing them needs `npm ci` in `apps/webapp`: the pre-push check regenerates the API client.
- One-time setup per machine: `brew install lefthook` (or `uv tool install lefthook`), then `lefthook install` in the main checkout. Worktrees share its hooks. Don't use the npm package: its `postinstall` rewrites the hooks on every `npm ci`.
- Personal tweaks go in `lefthook-local.yml` (ignored by git).

## Dead code

Before finishing work in `apps/webapp` or `apps/messaging`, run `npm run knip` there. Remove what it reports. If a finding is wrong, fix the Knip config, do not add ignore comments.
