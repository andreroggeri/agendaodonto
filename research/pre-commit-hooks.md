# Pre-commit hooks: is Lefthook the right fit?

Research for issue #295. Researched 2026-12-05 by Claude (AI agent) on André's behalf.

All numbers below come from a throwaway `git clone` of this repo on André's Mac (Apple Silicon, Node 22.14, uv 0.9.22). No hooks were installed in the real repo.

## Short answer

- **Fit: yes.** Lefthook handles our three apps from one `lefthook.yml`, each job running in its own app folder with its own `node_modules` or uv env. It works the same from a `git worktree` because hooks live in the shared `.git`.
- **Speed: fine.** A small commit in one app took **0.6-1.8 s** in total. A commit touching all three apps took **1.6-2.5 s**. A docs-only commit pays **~0.25 s**.
- **Three layers, not one:**
  - **Claude Code hook** (after each edit): lint the edited file only. Under 0.1 s for oxlint; ~1.2-1.9 s for messaging's ESLint 8.
  - **Git pre-commit** (Lefthook): lint staged files, whole-app `tsc`, and the Django migration check when models change.
  - **Git pre-push** (Lefthook): the "API client is up to date" check (~2.1 s).
  - **CI only:** tests (pytest needs Postgres and takes 12 s+), builds, Docker, CodeQL, PR size.
  - **Ruff and ty** join the pre-commit hook and the Claude Code hook right after their rollout PRs (#291, #292).
- **Alternatives:** prek is the only close second. It was ~1.5x slower in the same test and is still pre-1.0. husky + lint-staged needs a root `package.json` we don't have. pre-commit adds Python plumbing for no gain here.
- **Install Lefthook as a standalone binary** (Homebrew or `uv tool`), not as an npm dependency. The npm package installs git hooks on `npm ci`.

## 1. Does it handle this repo?

Yes. Each app keeps its own tools and lockfile, and Lefthook doesn't need to know about them:

| App | Lockfile | Tools run by the hook | How the tool is found |
|---|---|---|---|
| `apps/webapp` | `package-lock.json` | oxlint, `tsc` (TypeScript 7) | `root: apps/webapp/`, then `./node_modules/.bin/...` |
| `apps/messaging` | `package-lock.json` | ESLint 8, `tsc` (TypeScript 4.9) | `root: apps/messaging/`, then `./node_modules/.bin/...` |
| `apps/backend` | `uv.lock` | `manage.py makemigrations --check`; later Ruff and ty | `root: apps/backend/`, then `uv run --frozen ...` |

How it works ([root docs](https://github.com/evilmartians/lefthook/blob/master/docs/configuration/root.md), [glob docs](https://github.com/evilmartians/lefthook/blob/master/docs/configuration/glob.md)):

- `root:` sets the job's working folder. `{staged_files}` are then passed relative to it. Verified: the webapp job got `./src/App.tsx`.
- `glob:` is always matched from the repo root, not from `root`.
- Lefthook skips a job when no staged file matches. A webapp-only commit never touches messaging or the backend.
- `parallel: true` runs the jobs at the same time ([parallel docs](https://github.com/evilmartians/lefthook/blob/master/docs/configuration/parallel.md)).
- Set `glob_matcher: doublestar`. By default `**` means "one or more folders", so `src/**/*.ts` would miss `src/main.ts` ([glob_matcher docs](https://github.com/evilmartians/lefthook/blob/master/docs/configuration/glob_matcher.md)).

Two footguns I hit:

- **`root` also drops files outside it.** A pre-push job with `root: apps/webapp/` and a glob on `apps/backend/**` was always skipped. The docs say `root` filters file paths for pre-commit and pre-push. Fix: no `root` on that job, `cd` or `--prefix` in the command.
- **Use `./node_modules/.bin/x`, never `npx x`.** In a worktree without `node_modules`, `npx oxlint` quietly downloaded oxlint 1.96.0 (the repo pins ^1.95.0) and ran that. The recommended config fails fast with "No node_modules here, run npm ci first".

Auto-fix is safe with partial staging. With `stage_fixed: true` ([docs](https://github.com/evilmartians/lefthook/blob/master/docs/configuration/stage_fixed.md)), I staged one line, left another unstaged, and let Ruff reformat. Only the fixed staged line was committed, and the unstaged line was still in the file afterwards.

## 2. Speed

### Hook time on a small staged change (Lefthook 2.3.1, warm caches, 3 runs)

Measured as the wall time of the whole `git commit`, with the recommended config from section 6.

| Staged change | Jobs that ran | Time |
|---|---|---|
| Docs only (`FEATURES.md`) | none | 0.25-0.28 s |
| 1 line in `apps/webapp/src/App.tsx` | oxlint + tsc | 0.64-0.74 s |
| 1 line in `apps/messaging/src/database.ts` | ESLint + tsc | 1.46-1.84 s |
| 1 line in `apps/backend/patients/models.py` | migration check | 1.22-1.72 s |
| All three at once | all 5 | 1.57-2.48 s |
| Backend file, Ruff + ty on staged files (future) | ruff, ty | 0.23-0.51 s (ty here ran without `django-types`; see below) |
| First backend commit in a fresh worktree | migration check + uv creates `.venv` | 3.8 s (once) |
| Pre-push: API client check | `npm run api:generate` + `git diff` | 2.1-2.4 s |

The slowest part is ESLint 8 start-up (~1.2-1.7 s even for one file). If #294 moves messaging to oxlint, messaging commits drop to ~1 s.

### Each check on its own

| Check | Whole app | One file | Hook? |
|---|---|---|---|
| oxlint (webapp) | 0.2-0.6 s | 0.05-0.07 s | Yes |
| `tsc` webapp (TS 7, native) | 0.3-1.0 s | n/a (whole project) | Yes |
| ESLint 8 (messaging) | 1.7-2.2 s | 1.2-1.7 s | Yes |
| `tsc` messaging (TS 4.9) | 0.8-1.2 s | n/a | Yes |
| `makemigrations --check --dry-run` | 1.2 s, no DB needed | n/a | Yes, when models or migrations change |
| `npm run api:generate` + diff | 2.1 s | n/a | Pre-push |
| Ruff 0.17.6 check / format | 0.06 s / 0.07 s | 0.06 s | Yes, after the #291 rollout PR |
| ty 1.2.0 + `django-types` | 0.10-0.16 s | 0.08 s | Yes, after the #292 rollout PR |
| vitest messaging | 1.5 s | n/a | CI only |
| vitest webapp | not measured (fails on Node 22; `.nvmrc` wants 24) | n/a | CI only |
| pytest backend | 12.4 s, and 197 errors without Postgres | n/a | CI only |

Using `npx` instead of `./node_modules/.bin` added 0.15-0.5 s per tool.

### Ruff and ty today (relevant to #291 and #292)

- **Ruff:** my run used Ruff's defaults (46 findings, `ruff format` would change 37 of 79 files). With the config #291 recommends (120 columns, RUF012 ignored, migrations excluded), the one-off cleanup is **10 files / 48 lines, plus 8 findings fixed by hand** (PR #304, `research/backend-lint-ruff.md`).
- **ty:** with `django-types` installed, ty 1.2.0 gives **7 findings** in 0.10-0.16 s (re-run in the clone, same as PR #309, `research/backend-type-checking.md`). The PR that adds ty fixes all 7. My first run had no `django-types` and showed 106 false errors on `Model.objects`; ignore that number.
- Until those rollout PRs land, a hook on staged files would fail on old problems in any backend file you touch. Verified: touching `patients/views.py` failed. So add each tool to the hooks **right after its rollout PR** (Ruff after #291's, ty after #292's), not before.

## 3. Worktrees and agent sessions

### Worktrees: works, with one setup step per worktree

- `git worktree add` worktrees share `.git/hooks` with the main checkout (`git rev-parse --git-path hooks` points to the common `.git/hooks`). Install once, and every worktree runs the hooks. Verified in the clone.
- Lefthook reads `lefthook.yml` from the worktree you commit in, so a branch can change the config.
- `node_modules` is per worktree. A fresh worktree has none, so the webapp and messaging jobs fail with "run npm ci first". That is on purpose: a silent skip would hide errors.
- uv is easier: `uv run --frozen` creates `apps/backend/.venv` the first time (one-off 3.4 s, packages linked from uv's cache).
- **Footgun:** in a worktree, git sets `GIT_DIR` for hooks. Then `cd apps/webapp && git diff -- openapi.yml` looks in the wrong place and always passes. Verified: a stale `openapi.yml` passed in the worktree and failed in the main checkout. Fix: run `git diff` with paths from the repo root (done in section 6).
- The hook script that `lefthook install` writes stores the binary's absolute path. If Lefthook is not found anywhere, it prints "Can't find lefthook in PATH" and **lets the commit through**. CI still catches it.

### Agent sessions

- Claude Code commits with `git commit` through Bash. The hook output comes back as the tool result, so the agent sees the error and fixes it in the same turn. No push, no CI round-trip.
- Agents can skip hooks with `--no-verify` or `LEFTHOOK=0`. Add a rule to AGENTS.md, and a Claude Code PreToolUse hook that blocks `--no-verify` ([hooks docs](https://code.claude.com/docs/en/hooks)). The docs warn that a simple string match misses `-n`, so the rule in AGENTS.md matters too.
- `$CLAUDE_PROJECT_DIR` stays on the starting folder even if Claude enters a worktree ([hooks docs](https://code.claude.com/docs/en/hooks)). Hook scripts should work from the edited file's path, as the script in section 6 does.

### Claude Code hooks vs git hooks

| | Claude Code PostToolUse hook | Git pre-commit hook |
|---|---|---|
| When | Right after each Edit/Write | At `git commit` |
| Who | Claude only | Everyone: André, Claude, any other agent or editor |
| Scope | The one file just edited | All staged files, plus whole-app checks |
| Feedback | Exit 2: stderr is shown to Claude; the edit stays ([docs](https://code.claude.com/docs/en/hooks)) | Commit is refused with the error output |
| Good for | File-local lint and format: catches mistakes while Claude still has the context | Type checks across files, migration check |
| Bad for | `tsc`: mid-task, other files are often half-edited, so errors are noise | Nothing in our list over ~2.5 s |

They complement each other. Claude Code hooks give earlier feedback. Git hooks are the real gate, because they don't depend on which tool made the change.

I tested the PostToolUse script from section 6 with fake hook input: a lint error in messaging returned exit 2 with the ESLint message (1.9 s); a clean webapp file took 0.09 s; a non-code file took 0.02 s.

## 4. Alternatives

| | Lefthook | husky + lint-staged | pre-commit | prek |
|---|---|---|---|---|
| Version checked | 2.3.1 (Dec 2026) | husky 9.1.7, lint-staged 17.6.3 | 4.7.0 | 0.6.0 (Dec 2026) |
| Runtime | One Go binary | Node, at the repo root | Python | One Rust binary |
| Config | `lefthook.yml` | root `package.json` + `.lintstagedrc` per app | `.pre-commit-config.yaml` | Same as pre-commit, or `prek.toml` |
| Per-app folders | `root:` per job | Closest config per staged file ([README](https://github.com/lint-staged/lint-staged#how-to-use-lint-staged-in-a-multi-package-monorepo)) | `cd` in a shell `entry` | Workspace mode, one config per project ([docs](https://prek.j178.dev/monorepos/)) |
| Parallel jobs | Yes (`parallel: true`) | Yes, per config | No (not verified in docs) | Hooks sharing a `priority`; projects at the same depth ([docs](https://prek.j178.dev/)) |
| Measured on our 4 Node checks | ~1.6 s (also ran 2 backend jobs) | not run | not run | 2.4-3.0 s, one after another |
| Fit here | **Best** | Needs a root `package.json` and root `node_modules`. The repo has neither on `main`. A 4th npm install just for hooks. | Its strength is pinned third-party hook repos. We'd use only `language: system` hooks, so it's just slower plumbing. | Good, and compatible with pre-commit. Younger and pre-1.0; no clear gain over Lefthook for us. |

Sources: [husky docs](https://typicode.github.io/husky/), [lint-staged README](https://github.com/lint-staged/lint-staged), [pre-commit docs](https://pre-commit.com/), [prek docs](https://prek.j178.dev/), release pages on GitHub for each.

## 5. What runs where

| Check | Claude Code hook | Pre-commit | Pre-push | CI |
|---|---|---|---|---|
| oxlint on edited/staged webapp files | Yes | Yes | | Yes |
| ESLint on edited/staged messaging files | Yes | Yes | | Yes |
| `tsc` webapp / messaging | | Yes | | Yes |
| Django migration check (models or migrations staged) | | Yes | | Yes |
| API schema and client up to date (backend changed) | | | Yes | Yes |
| Ruff fix + format (after #291 and a one-off cleanup) | Yes | Yes (`stage_fixed`) | | Yes |
| ty on edited/staged files (after the #292 rollout PR) | Yes | Yes | | Yes |
| vitest, pytest | | | | Yes |
| Build, Docker build, CodeQL, dependency review, PR size | | | | Yes |

CI stays the source of truth. Hooks are a fast filter, not a replacement.

## 6. Recommended setup

### `lefthook.yml` (repo root)

Tested in the clone, from the main checkout and from a worktree. `lefthook validate` passes.

```yaml
# Fast checks on staged files, before each commit. Full checks stay in CI.
# Skip once (humans only): LEFTHOOK=0 git commit ...
glob_matcher: doublestar
output: [summary, failure, execution_out]

pre-commit:
  parallel: true
  jobs:
    - name: webapp lint
      root: apps/webapp/
      glob: "apps/webapp/src/**/*.{ts,tsx}"
      exclude:
        - "apps/webapp/src/api/generated/**"
        - "apps/webapp/src/routeTree.gen.ts"
      run: test -d node_modules || { echo "No node_modules here, run npm ci first"; exit 1; }; ./node_modules/.bin/oxlint {staged_files}
    - name: webapp typecheck
      root: apps/webapp/
      glob: "apps/webapp/**/*.{ts,tsx}"
      run: test -d node_modules || { echo "No node_modules here, run npm ci first"; exit 1; }; ./node_modules/.bin/tsc --noEmit
    - name: messaging lint
      root: apps/messaging/
      glob: "apps/messaging/src/**/*.ts"
      run: test -d node_modules || { echo "No node_modules here, run npm ci first"; exit 1; }; ./node_modules/.bin/eslint {staged_files}
    - name: messaging typecheck
      root: apps/messaging/
      glob: "apps/messaging/**/*.ts"
      run: test -d node_modules || { echo "No node_modules here, run npm ci first"; exit 1; }; ./node_modules/.bin/tsc --noEmit
    - name: backend migrations
      root: apps/backend/
      glob: "apps/backend/**/{models.py,models/*.py,migrations/*.py}"
      env:
        DJANGO_SETTINGS_MODULE: config.settings_test
      run: uv run --frozen python manage.py makemigrations --check --dry-run
    # Add right after the #291 rollout PR (Ruff in dev deps, backend cleaned up):
    # - name: backend ruff
    #   root: apps/backend/
    #   glob: "apps/backend/**/*.py"
    #   exclude: ["apps/backend/**/migrations/**"]  # files passed by name skip the tool's own exclude list
    #   run: uv run --frozen ruff check --fix {staged_files} && uv run --frozen ruff format {staged_files}
    #   stage_fixed: true
    # Add right after the #292 rollout PR (ty + django-types in dev deps, 7 findings fixed):
    # - name: backend ty
    #   root: apps/backend/
    #   glob: "apps/backend/**/*.py"
    #   exclude: ["apps/backend/**/migrations/**"]  # files passed by name skip the tool's own exclude list
    #   run: uv run --frozen ty check {staged_files}

pre-push:
  jobs:
    # No `root:` here: it would drop the backend files from the glob.
    # Paths from the repo root: inside a worktree git sets GIT_DIR for hooks.
    - name: api client up to date
      glob:
        - "apps/backend/**/*.py"
        - "apps/webapp/orval.config.ts"
      run: npm --prefix apps/webapp run api:generate && git diff --exit-code -- apps/webapp/openapi.yml apps/webapp/src/api/generated
```

### Claude Code hook: `.claude/hooks/lint-edited-file.sh`

```sh
#!/bin/sh
# PostToolUse hook: lint the one file Claude just edited. Exit 2 = show errors to Claude.
file=$(jq -r '.tool_input.file_path // empty')
[ -f "$file" ] || exit 0
top=$(git -C "$(dirname "$file")" rev-parse --show-toplevel 2>/dev/null) || exit 0
rel=${file#"$top"/}
case "$rel" in
  apps/webapp/src/api/generated/*|apps/webapp/src/routeTree.gen.ts) exit 0 ;;
  apps/webapp/src/*.ts|apps/webapp/src/*.tsx) app=webapp; cmd="node_modules/.bin/oxlint" ;;
  apps/messaging/src/*.ts) app=messaging; cmd="node_modules/.bin/eslint" ;;
  *) exit 0 ;;
esac
cd "$top/apps/$app" || exit 0
[ -x "$cmd" ] || exit 0   # no node_modules in this worktree: the git hook will say so
out=$("./$cmd" "${rel#apps/$app/}" 2>&1) || { echo "$out" >&2; exit 2; }
exit 0
```

Wired in `.claude/settings.json` (committed):

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [{ "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/lint-edited-file.sh", "timeout": 30 }]
      }
    ]
  }
}
```

**Use one shared script.** PR #304 (Ruff research) proposes its own `.claude/hooks/ruff.sh`. Don't add both: whichever PR lands second merges into this one script. After the #291 and #292 rollouts, add an `apps/backend/*.py` branch to the `case` that runs #304's commands (`uv run ruff format` + `uv run ruff check --fix` on the file) and then `uv run ty check` on the file (0.08 s).

### Setup steps

1. **Install Lefthook once per machine** as a standalone binary: `brew install lefthook` or `uv tool install lefthook` ([install docs](https://github.com/evilmartians/lefthook/tree/master/docs/installation)). Don't add it to an app's `package.json`: the npm package's `postinstall` runs the hook install ([node install docs](https://github.com/evilmartians/lefthook/blob/master/docs/installation/node.md)), so every `npm ci` would rewrite the shared hooks.
2. **Add `lefthook.yml`** at the repo root (one PR, with the Claude Code hook files).
3. **Run `lefthook install` once, in the main checkout.** It writes `.git/hooks/pre-commit` and `pre-push`. All worktrees use them.
4. **In each new worktree**, run `npm ci` in the Node apps you will touch. The backend needs nothing: `uv run` creates its env.
5. **Add to AGENTS.md:** "Don't skip git hooks (`--no-verify`, `LEFTHOOK=0`). Run `npm ci` in a Node app before committing to it." Optionally add the PreToolUse block for `--no-verify`.
6. **Personal tweaks** go in `lefthook-local.yml` (add it to `.gitignore`).
7. **Later:** uncomment the Ruff job right after the #291 rollout PR, and the ty job right after the #292 rollout PR. Add both to the shared Claude Code script at the same time.

## Open questions

- **Webapp tests on Node 22:** vitest failed on my Node 22.14 (the app's `.nvmrc` says 24). Not a hook question, but agents on older Node will hit it.
- **Not tested:** Linux/CI runners and Windows. Lefthook ships binaries for both, but I only ran macOS.
