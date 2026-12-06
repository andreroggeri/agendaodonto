# Dead code in the JS apps: Knip or Fallow?

Research for issue #293. Researched 2026-12-05 by Claude (AI agent) on André's behalf.

Both tools were run on `main` (commit `bddeb01`) after `npm ci` in `apps/webapp` and `apps/messaging`. Versions: Knip 6.52.0, Fallow 3.53.0, vulture 2.16, deptry 0.25.1.

## Short answer

- **Fit: yes.** Both tools work on our code with little or no config. Each app checks in about 1 second.
- **Pick Knip** for the JS apps. It found the same real issues as Fallow, with no false positives once generated code is excluded. Fallow had 2 kinds of false positives (it flagged `orval.config.ts` as unused, and flagged 4 class methods that Baileys calls).
- **Knip is the safer bet long term:** 4 years old, 12.8k stars, 224 plugins including Orval, Prisma and TanStack Router. Fallow is 9 months old and does much more (duplication, complexity, architecture), which we do not need now.
- **Python:** add **deptry** (unused or missing dependencies). It has 3 findings, all false positives that 1 config line fixes. **Skip vulture**: 164 findings, nearly all Django false positives.
- **Agents:** run `npx knip` in CI and tell agents in `AGENTS.md` to run it before finishing. Whole-app runs take ~1 s, so a "changed files only" mode is not needed.
- **Real dead code found today:** none. 9 exports are only used in their own file (the `export` keyword can go). 1 backend dataclass field (`SendResult.message_id`) is set but never read.

## 1. Findings on our code

### Raw counts (no config)

| App | Tool | Unused files | Unused exports | Unused types | Unused deps | Other | Total |
|---|---|---|---|---|---|---|---|
| webapp | Knip | 0 | 109 (102 in generated) | 78 (all generated) | 0 | 1 unlisted binary (`uv`) | 188 |
| webapp | Fallow | 1 (`orval.config.ts`) | 130 (123 in generated) | 91 (88 in generated) | 0 | - | 222 |
| messaging | Knip | 0 | 2 | 0 | 0 | - | 2 |
| messaging | Fallow | 0 | 2 | 0 | 0 | 4 unused class members | 6 |

"Generated" means `src/api/generated/` (Orval output). Most of the noise in webapp comes from there.

### After a small config (generated code excluded)

| App | Knip | Fallow |
|---|---|---|
| webapp | 7 exports | 7 exports + 3 types |
| messaging | 2 exports | 2 exports + 4 class members |

The configs used are in section 6 (Knip) and section 3 (Fallow).

### What each finding really is

| Finding | Tool | Verdict |
|---|---|---|
| `REMINDER_STATUS_LABEL`, `STATUS_COLORS`, `endOf`, `CALENDAR_HOURS`, `UNIT_MINUTES`, `fullCalendarVariables`, `aoVariables` (webapp) | both | **True, low value.** Used inside their own file only. Removing `export` is the fix. Not dead code. |
| `DEFAULT_SEND_TIMEOUT_MS`, `STALE_IN_PROGRESS_MS` (messaging) | both | **True, low value.** Same as above. |
| `ApiFormErrors`, `NavItem`, `LeadTime` types (webapp) | Fallow only | **Noise.** Types used in the signature of an exported function. Knip skips these on purpose. |
| `orval.config.ts` unused file | Fallow only | **False positive.** Orval reads it. Fallow has no Orval plugin; Knip does. |
| `RetryCounterCache.get/set/del/flushAll` (messaging) | Fallow only | **False positive.** The class implements Baileys' `CacheStore`; Baileys calls these methods. Still flagged with `--type-aware`. |
| `uv` unlisted binary (webapp `api:schema` script) | Knip only | **False positive.** System tool, not an npm package. One `ignoreBinaries` line. |
| ~190-210 exports/types in `src/api/generated/` | both | **Expected.** Orval writes a full client; we use part of it. Ignore. |

### Sensitivity check

To check that both tools catch real dead code, I added a throwaway unused file, an unused exported function, and an unused dependency (`left-pad`) in messaging, then removed them. **Both tools caught all 3.**

### Speed

Wall time per app, 3 warm runs each, including `npx` startup:

| App | Knip | Fallow |
|---|---|---|
| webapp (105 files) | 1.0-1.2 s | 0.6-0.8 s |
| messaging | 0.8-1.0 s | 0.9-1.3 s |

Fallow reports its own analysis time as 0.02-0.04 s. The rest is Node startup. At our size, speed does not matter.

## 2. Generated code: Orval, routeTree.gen.ts, Prisma

| Generated code | Knip | Fallow |
|---|---|---|
| Orval `src/api/generated/` | Reports unused generated exports. Hide them with `ignoreIssues` (exports and types only). It still sees imports *from* generated files, so `src/api/fetcher.ts` is not flagged. | Detects them as generated ("123 of these exports are in 5 generated files") but still reports them. Hide them with `ignoreExports`. Do **not** use `ignorePatterns`: it removes the files from the graph and creates new false positives (`ErrorType`, `BodyType` in `fetcher.ts`). |
| `orval.config.ts` | Has an [Orval plugin](https://knip.dev/reference/plugins/orval); config not flagged. | No Orval plugin; flags it. Add it to `entry`. |
| `routeTree.gen.ts` (TanStack Router) | Handled by the [TanStack Router plugin](https://knip.dev/reference/plugins/tanstack-router). No findings; Knip even says an `ignore` entry for it is not needed. | Handled by its tanstack-router plugin. No findings. |
| Prisma (messaging) | [Prisma plugin](https://knip.dev/reference/plugins/prisma) active. `prisma` (CLI, used in `scripts/entrypoint.sh` and CI) and `@prisma/client` not flagged. | Prisma plugin active. Same result. |

Messaging uses Prisma for real: `prisma/schema.prisma`, migrations, and `@prisma/client` in the message store, send ledger and WhatsApp session store. The client is generated into `node_modules/.prisma` by `npm ci`, so neither tool sees it as project code.

Plugins detected (from `knip --debug` and `fallow list --plugins`):

- webapp: Knip: MSW, Node.js, orval, Oxlint, TanStack Router, TypeScript, Vite, Vitest. Fallow: tanstack-router, vite, vitest, oxlint, typescript, msw.
- messaging: Knip: ESLint, Node.js, pino, Prisma, TypeScript, Vite, Vitest. Fallow: vitest, eslint, typescript, prisma.

### Express to Hono (PR #299)

Open PR #299 replaces Express with Hono and adds `hono`, `@hono/node-server`, `@hono/zod-openapi` and `zod`. Knip has no Hono plugin, but none is needed: Hono is plain imports from `src/`. **No config change expected.** Re-run Knip once #299 merges, in case `zod` is only used through `@hono/zod-openapi` and shows up as unused.

## 3. Knip vs Fallow

| | Knip | Fallow |
|---|---|---|
| Language | TypeScript (Node) | Rust (shipped via npm) |
| License | ISC | MIT |
| Age, stars | Since Oct 2022, 12.8k ([repo](https://github.com/webpro-nl/knip)) | Since Mar 2026, 5.5k ([repo](https://github.com/fallow-rs/fallow)) |
| Scope | Unused files, exports, types, deps, binaries; cycles ([help output](https://knip.dev/reference/cli)) | Same, plus duplication, complexity, architecture rules, feature flags, security candidates, mutation tests ([docs](https://fallow.tools/docs/)) |
| Unused class members | Not in v6 (removed for now, [v6 announcement](https://knip.dev/blog)) | Yes (gave false positives here) |
| Plugins | 224 ([list](https://knip.dev/reference/plugins)) | "over 100 frameworks" (npm description) |
| Auto-fix | `knip --fix` | `fallow fix` |
| False positives on our code | 1 (`uv` binary) | 2 kinds (Orval config, class methods) |

Fallow's extra checks are interesting later. On webapp its duplication check found 5 clone groups, mostly inside the generated Orval client. Not useful today.

Fallow config that got webapp to the "after" numbers above (for reference only):

```json
{
  "$schema": "https://raw.githubusercontent.com/fallow-rs/fallow/main/schema.json",
  "entry": ["orval.config.ts"],
  "ignoreExports": [{ "file": "src/api/generated/**", "exports": ["*"] }]
}
```

Fallow writes a `.fallow/` cache folder in each app (it git-ignores itself).

## 4. Python backend: vulture and deptry

Run after `uv sync` in `apps/backend`.

### deptry (unused and missing dependencies)

- Command: `uv run --with deptry deptry .` (0.95 s). [deptry docs](https://deptry.com/)
- Result: **3 findings, all false positives**:
  - `django-cors-headers`, `whitenoise`: loaded by name strings in `INSTALLED_APPS` / `MIDDLEWARE`, never imported.
  - `gunicorn`: started from the command line in the Dockerfile.
- Fix: one `per_rule_ignores` entry (section 6).
- **Footgun:** `uvx deptry .` (outside the project's environment) gave **31 false findings**. It cannot map `djangorestframework` to `rest_framework` without the installed packages. Always run it inside the project env.

### vulture (unused code)

- Command: `uvx vulture . --exclude .venv,migrations` (0.27 s). [vulture repo](https://github.com/jendrikseipp/vulture)
- Result: **164 findings** at the default 60% confidence: 104 variables, 29 classes, 29 methods, 1 function, 1 attribute. At 80%+: 5 findings.
- Nearly all are Django false positives: `Meta` classes, model and serializer fields, admin classes, `AppConfig`s, `perform_create`, `validate_<field>`, management commands, every setting in `settings.py`, `pytestmark`, and classes referenced by dotted string (auth backend, middleware). The 5 at 80%+ are unused arguments that the framework requires (`obj`, `kwargs`, `auto_schema`).
- Even with a long `--ignore-names` list for Django names, about 70 findings remain.
- One plausible real finding: `SendResult.message_id` in `core/messaging.py` is set but never read (only compared in tests).
- **Verdict: skip vulture.** Keeping its whitelist up to date costs more than the dead code it would catch.

## 5. Agent use

| Need | Knip | Fallow |
|---|---|---|
| JSON output | `--reporter json`: `{issues: [{file, exports: [{name, line, col}], dependencies, ...}]}`. Also `compact`, `github-actions`, `sarif`, `codeclimate` ([CLI](https://knip.dev/reference/cli)) | `--format json`: one entry per finding, with a stable `finding_id` and suggested `actions` (remove export, suppress line). Richer for agents. |
| MCP server | `@knip/mcp`. Its purpose is to help an agent **write `knip.json`**, not to run checks ([integrations](https://knip.dev/reference/integrations)) | `fallow-mcp` with many tools: `analyze`, `check_changed`, `trace_export`, `fix_preview`, `fix_apply`, and more. A few tools contact Fallow Cloud ([MCP docs](https://fallow.tools/docs/integrations/mcp/)) |
| Changed files only | No such mode. Runs the whole app (~1 s here). | `fallow audit --base <ref>` and `dead-code --changed-since <ref>`. Tested: it caught a new unused file and only that. |
| Agent setup | None needed | `fallow agent install` writes `AGENTS.md`/`CLAUDE.md` text, skills, `.mcp.json` and a commit hook ([first agent](https://fallow.tools/docs/start/first-agent/)) |
| CI | `npx knip` (exit code 1 on findings) | `fallow-rs/fallow@v3` action with PR comments ([first CI](https://fallow.tools/docs/start/first-ci/)) |

What this means for us:

- An MCP server adds little. Agents can run `npx knip --reporter compact` and read the output. Two lines per finding, cheap in tokens.
- Changed-files mode matters for big repos. Ours runs in 1 s, so the whole app is fine. It also catches the case changed-files misses: deleting the last user of an export in another file.
- Do not run `fallow agent install` in this repo. It edits `AGENTS.md`, `CLAUDE.md` and adds hooks; that should be a deliberate choice.

## 6. Recommended setup

### apps/webapp/knip.json

```json
{
  "$schema": "https://unpkg.com/knip@6/schema.json",
  "ignoreIssues": {
    "src/api/generated/**": ["exports", "types"]
  },
  "ignoreBinaries": ["uv"]
}
```

`ignoreIssues` hides only unused exports and types in generated files. Imports from them still count ([configuration](https://knip.dev/reference/configuration)). Do not use `ignore`; Knip's docs advise against it.

### apps/messaging

No config file needed. Knip's defaults handle Prisma, Vitest, ESLint and `ts-node-dev`.

### package.json (both apps)

```json
"scripts": { "knip": "knip" },
"devDependencies": { "knip": "^6.52.0" }
```

Pinning Knip as a dev dependency keeps CI and local runs on the same version.

### CI step

Add to the `check` job in `webapp-pull-request.yml` (after the Lint step) and to the `lint` job in `messaging-pull-request.yml` (after `npm ci`):

```yaml
      - name: Dead code (Knip)
        run: npm run knip
```

### apps/backend/pyproject.toml

```toml
[tool.deptry.per_rule_ignores]
DEP002 = ["django-cors-headers", "whitenoise", "gunicorn"]
```

Add `deptry` to the `dev` dependency group, then in `backend-pull-request.yml` after `uv sync --frozen`:

```yaml
      - name: Unused dependencies (deptry)
        run: uv run deptry .
```

### AGENTS.md line

> Before finishing work in `apps/webapp` or `apps/messaging`, run `npm run knip` there. Remove what it reports. If a finding is wrong, fix the Knip config, do not add ignore comments.

### Rollout

1. PR 1: add Knip to both apps with the config above, and remove the 9 needless `export` keywords so CI starts green. Small (well under 100 lines).
2. PR 2: add deptry to the backend with the ignore list and CI step.
3. PR 3: the `AGENTS.md` line.
4. After PR #299 merges: re-run Knip in messaging and adjust if needed.

## Not verified

- Knip's `@knip/mcp` tool list. Its docs describe the purpose, not the tools.
- Whether Knip v6 will bring back unused class members, and when.
- Fallow on a larger codebase. Our apps are too small to show speed differences.
- Python alternatives beyond vulture and deptry (for example Skylos). I tried Skylos briefly; it did not produce output and I did not dig further.
