# Backend linting and formatting: is Ruff the right fit?

Research for issue #291. Researched 2026-12-05 by Claude (AI agent) on André's behalf.

All numbers below come from running Ruff 0.17.6 (latest, released 2026-11-19) on `apps/backend` at `origin/main`. Nothing was committed except this file.

## Short answer

- **Fit: yes.** Ruff covers lint, import sorting and formatting in one fast tool (0.07 s for the whole backend with every rule on). It comes from the uv team, so it fits our tooling.
- **The codebase is already close to clean.** With the proposed config, the first `ruff format` + `ruff check --fix` changes **10 files, 48 lines**. Then **8 findings** are left to fix by hand.
- **Use `line-length = 120`.** The code was clearly written to about 120 columns. At Ruff's default of 88, the first format would change 1,191 lines in 32 files (excluding migrations) and need 4+ PRs. At 120 it fits in one small PR.
- **Rule sets:** keep Ruff's new default set and add `B`, `UP`, `DJ`, `S`, `DTZ`, `C90`, `PT`, `PERF`, `SIM`, `N`, `T20`. Turn off `RUF012` (41 false alarms on Django and DRF class attributes). Skip `D`, `ANN`, `PL`, `ARG`, `EM`, `TRY`, `Q`, `COM`.
- **Rollout: 2 PRs, then 1 optional PR** for the agent hook. Each one is far under the 500-line / 19-file cap.
- **Agents:** run `ruff format` and `ruff check --fix` after each edit through a Claude Code `PostToolUse` hook. The same pinned version runs in CI.

## 1. What changed in Ruff recently (matters for the config)

- **Ruff 0.16 (July 2026) enabled 413 rules by default, up from 59.** It also formats Python code blocks in Markdown files by default. [0.16.0 release](https://github.com/astral-sh/ruff/releases/tag/0.16.0), [Default rules](https://docs.astral.sh/ruff/default-rules/) Ruff 0.17.6 has 407 default rules (checked with `ruff check --show-settings`).
- **Ruff 0.17 (October 2026) dropped most `DTZ` rules from the default set.** [0.17.0 release](https://github.com/astral-sh/ruff/releases/tag/0.17.0)
- So the default set already includes most of `F`, `B`, `UP`, `SIM`, `I001` (import sorting), `RUF`, parts of `S`, `PERF`, `PT`, `BLE`. Older blog posts that say "Ruff defaults to `E` + `F` only" are out of date.
- Ruff reads `requires-python = ">=3.13,<3.14"` from our `pyproject.toml`, so it targets Python 3.13 with no extra setting. [Configuration docs](https://docs.astral.sh/ruff/configuration/#inferring-the-python-version)

## 2. Rule sets: signal vs noise on our code

Each set was run on its own with `uvx ruff check --select <SET>` (defaults: no `--select`). Migrations are included in these raw counts.

| Rule set | Hits | Main rules hit | Verdict |
|---|---|---|---|
| Default set (407 rules) | 46 | 41 `RUF012`, 3 `I001`, 1 `BLE001`, 1 `RUF100` | Keep, minus `RUF012` |
| `F` (pyflakes, full) | 0 | - | Keep (default) |
| `B` (bugbear, full) | 0 | - | Add: free guardrail (mutable defaults, `raise ... from`) |
| `UP` (pyupgrade, full) | 0 | - | Add: free, keeps agents on modern syntax |
| `I` (isort) | 3 | `I001` | Keep (default), auto-fix |
| `DJ` (Django) | 1 | `DJ012` model body order (`reminders/models.py`) | Add: real, Django-specific |
| `S` (bandit) | 375 | 372 `S101` (`assert` in tests), `S105`, `S106`, `S108` | Add, but ignore `S101`/`S105`/`S106` in `tests/` |
| `DTZ` (timezones) | 1 | `DTZ005` naive `datetime.now()` | Add: real risk in a scheduling app |
| `C90` (complexity) | 1 | `C901` `legacy_import.build` (15) | Add, limit 12 |
| `SIM` | 1 | `SIM300` | Add (mostly default already) |
| `PERF` | 1 | `PERF401` | Add (cheap) |
| `PT` (pytest) | 1 | `PT018` | Add (cheap) |
| `N` (naming) | 3 | `N818` x2, `N806` x1 (`User = get_user_model()`) | Add, ignore `N806`, `N818` |
| `T20` (print) | 0 | - | Add: stops agents leaving `print()` |
| `RUF` (full) | 43 | 41 `RUF012` | Keep, ignore `RUF012` |
| `E` (pycodestyle) | 357 | all `E501` at 88 cols | Let the formatter own line length |
| `PL` (pylint rules) | 137 | 128 `PLR2004` magic numbers (mostly tests) | Noise |
| `ARG` | 26 | `ARG002`: DRF/admin method signatures | Noise (framework fixes the signature) |
| `TRY` / `EM` | 15 / 16 | long messages in exceptions | Noise for us |
| `FBT` | 3 | bool default args | Noise |
| `Q` / `COM` | 101 / 28 | quotes, trailing commas | Conflicts with the formatter. Do not enable. [Formatter docs](https://docs.astral.sh/ruff/formatter/#conflicting-lint-rules) |
| `D` / `ANN` | 473 / 752 | docstrings / type hints | Noise for now |

Why `RUF012` is noise here: it flags mutable class attributes like `list_display = [...]`, `fields = [...]` and `permission_classes = [...]`. That is how Django and DRF are meant to be used. All 41 hits are of this kind (29 outside migrations). [RUF012 docs](https://docs.astral.sh/ruff/rules/mutable-class-default/)

Celery: Ruff has no Celery-specific rules. The general sets still apply to task code (`B`, `S`, `DTZ` for naive datetimes in scheduling, `BLE` for blind `except` around retries). Our only Celery module, `config/celery.py`, has zero findings with the proposed config.

**Result with the proposed config (section 6), migrations excluded: 11 findings.** 3 are auto-fixable (`I001`, `RUF100`, `SIM300`). The 8 left:

| Finding | File | Suggested fix |
|---|---|---|
| `BLE001` blind `except Exception` | `core/views.py` (health check) | Catch `django.db.DatabaseError` |
| `DTZ005` naive `datetime.now()` | `core/management/commands/import_legacy.py` | `django.utils.timezone.localtime()` (São Paulo time in the filename; `now()` would be UTC) |
| `S108` hard-coded `/tmp` path | same file | `tempfile.gettempdir()` (keep it outside the repo) |
| `S106` "password" `token_prefix` | `core/schema.py` | False positive: `# noqa: S106` |
| `C901` complexity 15 | `core/legacy_import.py` | One-off import script: `# noqa: C901` |
| `PERF401` | `core/legacy_import.py` | Use `list.extend` |
| `DJ012` field after manager | `reminders/models.py` | Move the field above the manager |
| `PT018` `assert a and b` | `tests/test_appointments.py` | Split into two asserts |

## 3. How big is the first format?

Measured on a scratch copy with `ruff format` + `git diff --numstat` (added + deleted lines).

**Per Django app folder, by line length (Ruff defaults: double quotes):**

| Folder | 88 cols (default) | 100 cols | 120 cols |
|---|---|---|---|
| `appointments` | 12 lines / 2 files | 4 / 1 | 4 / 1 |
| `config` | 27 / 2 | 0 | 0 |
| `core` | 222 / 6 | 137 / 6 | 3 / 1 |
| `dental_plans` | 4 / 1 | 0 | 0 |
| `patients` | 24 / 3 | 8 / 2 | 0 |
| `reminders` | 99 / 6 | 35 / 5 | 0 |
| `tests` | 803 / 12 | 386 / 10 | 33 / 5 |
| **Total, no migrations** | **1,191 / 32** | **570 / 24** | **40 / 7** |
| `*/migrations/` (exempt anyway) | 226 / 5 | 207 / 5 | 171 / 5 |

Other findings:

- **Quotes:** the code already uses double quotes. `quote-style = "single"` would change 3,071 lines. Keep the default.
- **Migrations:** exclude them. They are generated, already exempt from the PR size rule, and reformatting them is churn.
- **88 vs 120:** Django itself uses Black at 88. But matching our existing code costs 40 lines instead of ~1,200. Pick 120.

## 4. Rollout plan (respects 500 lines / 19 files)

Sizes are estimates from the real numbers above. `uv.lock` does not count (`.github/pr-size-exempt`).

| PR | What | Files | Lines |
|---|---|---|---|
| 1 | Fix the 8 manual findings from section 2. No config yet. Plain code fixes, reviewable alone. | ~6 | ~30 |
| 2 | Add `ruff==0.17.6` to the `dev` group (`uv.lock` exempt), add `[tool.ruff]` config, add the CI lint job, run `ruff format .` and `ruff check --fix .`, update `FEATURES.md`. | ~14 (13 counted) | ~100 (48 format/fix + ~25 config + ~20 CI + ~3 FEATURES) |
| 3 (optional) | Agent hook: `.claude/settings.json` + `.claude/hooks/ruff.sh`, one line in `AGENTS.md` ("backend: `uv run ruff format . && uv run ruff check --fix .` before committing"). | 3 | ~40 |

Why this order: PR 2 turns on the CI check. It must land green, so the hand fixes go first. Merging fixes and format in one PR would hit 19 files (13 + 6), right at the cap.

**If you prefer 88 columns,** the format alone is 1,191 lines. Split by folder after PR 2 (CI runs `ruff format --check` only on formatted folders, or folders are listed in `extend-exclude` and removed one by one):
- PR A: `core`, `config`, `dental_plans`, `appointments`, `patients` (~289 lines, 14 files)
- PR B: `reminders` + first half of `tests` (~500 lines)
- PR C, D: rest of `tests` (~400 lines)

That is 4 extra PRs of pure whitespace. Not worth it.

## 5. How agents use it

**Commands agents need:**
- `uv run ruff format .` then `uv run ruff check --fix .` from `apps/backend`. Format first, then lint, as Ruff recommends. [Formatter docs](https://docs.astral.sh/ruff/formatter/)
- `--fix` applies only "safe" fixes. `--unsafe-fixes` can change behavior; agents should not use it blindly. [Fix safety](https://docs.astral.sh/ruff/linter/#fix-safety)
- `--output-format json` gives one object per finding: `code`, `message`, `filename`, `location`, `end_location`, `fix`, `url`. Verified on our code. `concise` (one line per finding) is easier for an agent to read in a hook. [output-format setting](https://docs.astral.sh/ruff/settings/#output-format)
- Suppress one line with `# noqa: CODE` (or `# ruff: ignore[CODE]` since 0.16). `RUF100` flags stale `noqa` comments. [0.16.0 release](https://github.com/astral-sh/ruff/releases/tag/0.16.0)

**Pin the version in `uv.lock`.** Use `uv run ruff`, not `uvx ruff`. Then agents, editors and CI run the same version. Footgun: a new Ruff minor version can enable new default rules (0.16 and 0.17 both did), so an unpinned `uvx ruff` in CI could fail PRs that changed nothing.

**Claude Code `PostToolUse` hook** (PR 3). It runs after every `Edit`/`Write`. Exit code 2 sends stderr back to Claude so it fixes what is left. [Hooks docs](https://code.claude.com/docs/en/hooks)

`.claude/settings.json`:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [{ "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/ruff.sh" }]
      }
    ]
  }
}
```

`.claude/hooks/ruff.sh`:

```bash
#!/usr/bin/env bash
# Format and lint backend Python files right after Claude edits them.
f=$(jq -r '.tool_input.file_path // empty')
case "$f" in
  */apps/backend/*.py) ;;
  *) exit 0 ;;
esac
backend="${f%%/apps/backend/*}/apps/backend"   # works inside worktrees too
uv run --project "$backend" ruff format --quiet "$f"
if ! out=$(uv run --project "$backend" ruff check --fix --output-format concise "$f" 2>&1); then
  echo "$out" >&2
  exit 2
fi
```

Footgun: The hooks docs say `$CLAUDE_PROJECT_DIR` stays on the main project root even when Claude works in a worktree ([Hooks docs](https://code.claude.com/docs/en/hooks)). So the script finds the backend folder from the edited file's path, not from that variable. Not verified end to end: the `tool_input.file_path` field name is the documented Edit/Write input, but I did not run the hook in a live session.

**Editors:** Ruff ships a language server (`ruff server`). The VS Code extension uses it; other editors connect to it directly. [Editor setup](https://docs.astral.sh/ruff/editors/setup/) PyCharm support exists through a plugin (not tested).

**CI step.** Add a separate job to `.github/workflows/backend-pull-request.yml`. It needs no Postgres, so it gives feedback faster than `test`:

```yaml
  lint:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: apps/backend
    steps:
      - uses: actions/checkout@v4
      - name: Set up uv
        uses: astral-sh/setup-uv@v6
        with:
          version: "0.9.22"
          enable-cache: true
          cache-dependency-glob: apps/backend/uv.lock
      - name: Install dev tools
        run: uv sync --frozen --only-group dev
      - name: Lint
        run: uv run --no-sync ruff check --output-format github .
      - name: Format check
        run: uv run --no-sync ruff format --check .
```

`--output-format github` turns findings into inline PR annotations. [output-format setting](https://docs.astral.sh/ruff/settings/#output-format) The official [ruff-action](https://github.com/astral-sh/ruff-action) (v4.1.0) also works, but it would not read the version from `uv.lock`; the steps above match the existing job.

## 6. Proposed config

For `apps/backend/pyproject.toml` (in PR 2, not added here):

```toml
[tool.ruff]
line-length = 120                     # matches the existing code
extend-exclude = ["*/migrations/*"]   # generated by Django
# target-version comes from requires-python (3.13)

[tool.ruff.lint]
# Ruff's default set (407 rules in 0.17.6) plus:
extend-select = [
    "B",    # bugbear, full set
    "UP",   # pyupgrade, full set
    "DJ",   # Django
    "S",    # bandit security checks
    "DTZ",  # timezone-naive datetimes
    "C90",  # complexity
    "PT",   # pytest style
    "PERF", # performance
    "SIM",  # simplify
    "N",    # naming
    "T20",  # no print()
]
ignore = [
    "RUF012", # mutable class attrs: normal in Django/DRF (Meta.fields, list_display)
    "N806",   # User = get_user_model() is the Django idiom
    "N818",   # exception names without "Error" suffix are fine
]

[tool.ruff.lint.per-file-ignores]
"tests/**" = ["S101", "S105", "S106"]  # assert and fake tokens are fine in tests

[tool.ruff.lint.mccabe]
max-complexity = 12
```

Tested on a scratch copy: 11 findings, 3 auto-fixed, 8 by hand (section 2). Format + fix: 10 files, 48 lines.

## 7. Alternatives

| | Ruff | Black + Flake8 (+ isort, bugbear) | Pylint (+ pylint-django) |
|---|---|---|---|
| Tools to install and configure | 1 | 3-4 | 1-2, plus a formatter |
| Formatter | Yes, >99.9% of lines identical to Black on Django's own code | Black | None |
| Speed | 0.07 s on our backend, all rules | Not measured | Not measured. Imports Django to infer types, much slower |
| Django awareness | `DJ` rules (syntax only) | `flake8-django` plugin | pylint-django understands models and managers (deeper) |
| Auto-fix | Yes (`--fix`) | Formatting only | No |
| Agent-friendly output | JSON, concise, GitHub annotations | Text | JSON |
| Latest | 0.17.6 (Nov 2026) | Black 26.10.1, Flake8 7.5.0 | Pylint 4.1.5, pylint-django 2.8.0 |

Sources: [Ruff formatter](https://docs.astral.sh/ruff/formatter/), [Black](https://github.com/psf/black), [Flake8](https://github.com/PyCQA/flake8), [Pylint](https://github.com/pylint-dev/pylint), [pylint-django](https://github.com/pylint-dev/pylint-django). Black, Flake8 and Pylint were not run on our code.

Verdict: Black + Flake8 does the same job with more moving parts and no lint auto-fix. Ruff re-implements Flake8's popular plugins (bugbear, bandit, isort, pyupgrade) as rule sets. Pylint finds a few deeper bugs through type inference, but it is slow, noisy on Django without a plugin, and has no formatter. Not worth adding next to Ruff now; a type checker would be the better next step if we want deeper checks.

## Open questions

- **Line length 120 vs 88.** Picked 120 because it matches the code and keeps the rollout to one small PR. Switch to 88 only if you want Django's own style; the cost is 4 extra PRs.
- **Markdown formatting.** Ruff 0.16+ formats Python blocks in `.md` files by default. `apps/backend/README.md` needed no change. Left on.
