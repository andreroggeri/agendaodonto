# Agent rules

## PR size (hard rule)

A PR may change at most **500 lines** (added + deleted) and at most **19 files**.

- Generated and machine-written files don't count: lock files, the generated API schema and client, the generated router tree, migrations and test snapshots. The list is in `.github/pr-size-exempt`.
- CI enforces this (`.github/workflows/pr-size.yml`). Check before opening a PR: `scripts/pr-size.sh origin/<base-branch>`.
- Too big? Split it into smaller PRs, each one reviewable on its own. Stack them only when one really needs the other's code.
- Exemptions are rare. Ask André in the PR and say why it can't be split. Only he adds the `size-exemption` label.
