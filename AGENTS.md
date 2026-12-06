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

## Backend lint and format

Before committing backend changes, run `uv run ruff format . && uv run ruff check --fix .` in `apps/backend`. Use `uv run ruff`, not `uvx ruff`, so you get the version pinned in `uv.lock`.
