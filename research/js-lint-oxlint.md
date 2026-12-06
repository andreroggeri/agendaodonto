# One JS linter and formatter for messaging and webapp

Research for issue #294. Researched 2026-12-05 by Claude (AI agent) on André's behalf.

Scope: `apps/messaging` and `apps/webapp` on `main` (commit `bddeb01`). Tool versions used: ESLint 8.57.1, oxlint 1.95.0 (webapp) and 1.96.0 (latest), oxlint-tsgolint 7.0.2009, oxfmt 0.81.0, Biome 2.6.10, Prettier 3.10.2, TypeScript 4.9.5 / 5.9.3 / 6.0.3 / 7.0.2.

## Short answer

- **Fit: yes.** oxlint covers 140 of the 194 ESLint rules active in messaging. 44 more are formatting rules that a formatter replaces. Only 10 are not covered, and 6 of those are already caught by the TypeScript compiler.
- **Type-aware rules: yes, turn them on in both apps.** 18 of the active rules need type info (e.g. `no-floating-promises`, `no-misused-promises`). oxlint's type-aware mode runs them in 0.13 s on messaging, with the same result as ESLint.
- **Same findings, much faster.** On `main`, ESLint and oxlint (with the same rules) both report 0 problems in `apps/messaging/src`. Median time: ESLint 1.78 s, oxlint 0.08 s, oxlint type-aware 0.13 s.
- **Bug found:** `npm run lint` in messaging skips `src/index.ts`, `database.ts`, `logging.ts`, `settings.ts` and all tests (the unquoted glob `src/**/*.ts` only matches one folder level). The move fixes this.
- **Formatter: oxfmt.** Same output as Prettier and Biome on our code (within 1 file), 5x faster than Prettier, same toolchain and config style as oxlint, and it can migrate the Prettier config. Keep each app's semicolon style for now so the reformat is small (30 files, 434 lines). Run it only on code folders (`oxfmt src test`), not the whole app.
- **TypeScript: separate work.** Open PR #299 already moves messaging to TS 5.9.3. Going to TS 7 needs `ts-node-dev` replaced, because TS 7 has no classic JS API. Do it in its own PR after the lint move.
- **Migration: 6 small PRs**, all under the 500-line / 19-file cap. Start after #299 merges.

## 1. What each app uses today

| | messaging | webapp |
|---|---|---|
| Linter | ESLint 8.57.1 + `eslint-config-standard-with-typescript` 23 + `@typescript-eslint` 5.62 | oxlint 1.95.0, no config file (defaults) |
| Lint script | `eslint src/**/*.ts` | `oxlint src --ignore-pattern ...generated...` |
| Formatter | `.prettierrc` exists, but Prettier is not installed and not run in CI | none |
| TypeScript | 4.9.5 (checked with `npx tsc -v`) | 7.0.2 |
| Files | 13 src + 4 test `.ts` | 65 hand-written `.ts`/`.tsx` (generated client excluded) |

Problems with the messaging setup:

- ESLint 8 reached end of life on 2024-10-05. ESLint 9 also went EOL on 2026-08-06; only v10 is supported. [ESLint version support](https://eslint.org/version-support)
- `eslint-config-standard-with-typescript` is deprecated on npm: "Please use eslint-config-love, instead." (`npm view eslint-config-standard-with-typescript deprecated`)
- `@typescript-eslint` 5.62 supports TS `>=3.3.1 <5.2.0` (from its `warnAboutTSVersion.js`), so PR #299's TS 5.9 bump already pushes it out of range.
- The `.prettierrc` has a bogus key (`semicolon: [...]`, a TSLint option). Prettier warns and ignores it.
- The lint glob bug above. `sh -c 'echo src/**/*.ts'` lists only 9 of 13 src files. Tests are never linted.

## 2. ESLint rules in effect, mapped to oxlint

Method: `npm ci`, then `npx eslint --print-config src/index.ts` (227 rules listed, 194 not `off`). Each rule was matched against `oxlint --rules --format=json` (oxlint 1.95.0, 873 rules, 62 type-aware). Full rule list: [oxlint rules](https://oxc.rs/docs/guide/usage/linter/rules.html).

| Result | Rules | Notes |
|---|---|---|
| Covered (no types needed) | 122 | 83 core, 28 `@typescript-eslint`, 6 `import`, 4 `n` (node), 1 `promise`. 3 are in oxlint's "nursery" group: `typescript/prefer-optional-chain`, `import/export`, `no-unreachable-loop`. |
| Covered only by type-aware oxlint | 18 | Listed below |
| Formatting rules | 44 | `indent`, `quotes`, `key-spacing`, `comma-spacing`, `eol-last`, etc. oxlint does not do formatting on purpose. The formatter replaces them. |
| Not covered | 10 | Listed below |

**Type-aware only (18):** `dot-notation`, `no-base-to-string`, `no-floating-promises`, `no-for-in-array`, `no-implied-eval`, `no-misused-promises`, `no-unnecessary-boolean-literal-compare`, `no-unnecessary-type-assertion`, `prefer-includes`, `prefer-nullish-coalescing`, `prefer-optional-chain`, `prefer-readonly`, `prefer-reduce-type-parameter`, `promise-function-async`, `require-array-sort-compare`, `restrict-plus-operands`, `restrict-template-expressions`, `return-await` (all `@typescript-eslint/`).

**Not covered (10):**

| ESLint rule | Impact | Replacement |
|---|---|---|
| `no-dupe-args`, `no-octal`, `no-octal-escape`, `no-new-symbol` | None | The TypeScript compiler already rejects these. |
| `no-new-object` | None | oxlint `no-object-constructor` (same check, newer name). |
| `no-undef-init` | Low | `unicorn/no-useless-undefined` is close. |
| `no-mixed-operators` | Low | Style only. Not covered. |
| `n/no-deprecated-api` | Low | Type-aware `typescript/no-deprecated` catches `@deprecated` Node APIs via `@types/node`. |
| `n/process-exit-as-throw` | None | Only changes ESLint's code-path analysis. No report of its own. |
| `@typescript-eslint/naming-convention` | Low | Not covered. Ours only allows camelCase/PascalCase/UPPER_CASE variable names. |

Config detail: one option was renamed. `restrict-plus-operands` `checkCompoundAssignments: true` must become `skipCompoundAssignments: false`. oxlint rejected the old name with a clear error.

**Do we need type-aware rules?** Yes, for messaging at least. It is promise-heavy Node code (Baileys socket, Prisma, HTTP handlers). `no-floating-promises` and `no-misused-promises` are the rules most likely to catch real bugs there. They cost almost nothing (0.13 s). Turn them on in webapp too: it already uses TS 7, which is what the type-aware engine uses.

Type-aware status: the oxlint docs say "Rule coverage is incomplete (but very close)", with 60 of 62 typescript-eslint type-aware rules supported. It needs the `oxlint-tsgolint` package (Go port of TS 7.0); no TypeScript install needed. Options deprecated in TS 6 or removed in TS 7 must be gone from `tsconfig.json`. [Type-aware linting](https://oxc.rs/docs/guide/usage/linter/type-aware.html). Our messaging `tsconfig.json` passes: `tsc` 7.0.2 compiles it with no errors.

## 3. Real runs on messaging (`main`)

All runs on an Apple Silicon Mac, warm cache, median of 7 runs. oxlint used a config that mirrors the 140 covered ESLint rules with the same options.

| Run | Files | Findings | Time |
|---|---|---|---|
| `npm run lint` (ESLint, current glob) | 9 src | 0 | 1.75 s |
| ESLint, fixed glob `'src/**/*.ts'` | 13 src | 0 | 1.78 s |
| ESLint on `test/**` | 4 test | 4 parse errors (tests are not in `tsconfig.json`) | - |
| oxlint, mirrored rules, no types | 13 src | 0 | 0.075 s |
| oxlint, mirrored rules + 18 type-aware | 13 src | 0 | 0.128 s |
| oxlint, mirrored rules, on `test/` | 4 test | 2 (`promise/param-names` in `test/http.test.ts`) | - |
| oxlint defaults (as webapp runs it) | src + test | 3 warnings | 0.05 s |

Sanity check that the type-aware rules really run: a scratch file with an un-awaited promise and `${{a: 1}}` in a template got `no-floating-promises`, `no-base-to-string` and `restrict-template-expressions` errors.

Proposed config (section 6) on both apps:

- messaging: 5 findings, all in tests (`no-unsafe-optional-chaining` x2, `require-array-sort-compare` x2, `vitest/require-to-throw-message` x1 at `test/pg-auth-state.test.ts:76`). Run time 0.19 s for src + test.
- webapp: 7 findings. 3 `jsx-a11y/prefer-tag-over-role`, 2 `no-unnecessary-type-assertion`, 1 `no-misused-spread`, 1 `unbound-method`. Run time 0.39 s.

## 4. PR #299 (Express to Hono)

It does not change the plan. Three effects:

- It bumps TypeScript to 5.9.3 (needed by zod 4). So the "TS 4.9" problem is mostly solved by #299.
- It edits `apps/messaging/package.json`. Start the lint PR after #299 merges, to avoid a lockfile conflict.
- With Hono, route handlers return `Promise<Response>`. The `no-misused-promises` `checksVoidReturn: false` override exists for Express's void-returning handlers. After #299, try removing it; keep it if Baileys event callbacks trip it. (Not tested on #299's branch.)

## 5. Formatter: Prettier vs oxfmt vs Biome

Settings for all three: single quotes, trailing commas, width 120, messaging with semicolons, webapp without (each app's current style). Width 120 gives the fewest changes in both apps (webapp: 50 files at width 80, 43 at 100, 25 at 120).

Files and lines each tool would change (`--check` / `--list-different`, lines = added + removed):

| Tool | messaging (17 files) | webapp (65 files) | `--check` time, webapp |
|---|---|---|---|
| Prettier 3.10.2 | 5 files, 25 lines | 25 files, 412 lines | 0.52 s |
| oxfmt 0.81.0 | 4 files, 21 lines | 25 files, 412 lines | 0.09 s |
| Biome 2.6.10 | 4 files, 21 lines | 25 files, 412 lines | 0.06 s |

The only difference: Prettier collapses one union type in `src/store/send-ledger.ts` onto one line; oxfmt and Biome keep it.

If both apps used one semicolon style instead:

| Style | messaging | webapp |
|---|---|---|
| No semicolons | 17 files, 1,259 lines | 25 files, 412 lines |
| Semicolons | 4 files, 21 lines | 65 files, 4,408 lines |

**Pick: oxfmt, one root config, per-app `semi`.**

- Output matches Prettier on our code. oxfmt treats Prettier's output as its baseline and reports ~99% exact matches on its real-world suite. [oxfmt docs](https://oxc.rs/docs/guide/usage/formatter.html)
- Same project and config style as oxlint. One vendor, one editor extension.
- Config supports `overrides` by file glob, so one root `.oxfmtrc.json` can set `semi: true` for `apps/messaging/**`. [oxfmt config reference](https://oxc.rs/docs/guide/usage/formatter/config-file-reference.html). Tested: running oxfmt inside `apps/messaging` found the root config and applied the override.
- `oxfmt --migrate=prettier` exists (seen in `oxfmt --help`).
- Biome is as fast and as close, but its main value is its own linter, which we would not use. Its config is a second style to learn.
- Prettier is the safe fallback. The options have the same names, so switching back is one file.

Risk: oxfmt is still 0.x (0.81.0, first release 2025-09-12, per npm). The docs do not call it alpha or beta. Pin the exact version.

Unifying the semicolon style later is optional and mechanical: dropping semicolons in messaging is 1,259 lines, so 3 PRs.

## 6. Proposed shared config (for the doc only)

Layout: shared files at the repo root, each app keeps `oxlint`, `oxlint-tsgolint` and `oxfmt` in its own `devDependencies` (apps have separate `package.json` files and CI jobs). oxlint resolves `extends` paths relative to the file, and `options.typeAware` is only read from the config that oxlint loads first, so each app sets it. [oxlint config](https://oxc.rs/docs/guide/usage/linter/config.html)

`oxlint.base.json` (repo root):

```json
{
  "$schema": "https://raw.githubusercontent.com/oxc-project/oxc/main/npm/oxlint/configuration_schema.json",
  "plugins": ["typescript", "unicorn", "oxc", "import", "promise"],
  "categories": { "correctness": "error" },
  "rules": {
    "eqeqeq": ["error", "always", { "null": "ignore" }],
    "no-var": "error",
    "prefer-const": "error",
    "no-unused-vars": ["error", { "args": "none", "caughtErrors": "none", "ignoreRestSiblings": true }],
    "typescript/no-floating-promises": "error",
    "typescript/no-misused-promises": "error",
    "typescript/await-thenable": "error",
    "typescript/no-base-to-string": "error",
    "typescript/restrict-template-expressions": ["error", { "allowNumber": true }],
    "typescript/no-unnecessary-type-assertion": "error"
  }
}
```

`apps/messaging/.oxlintrc.json`:

```json
{
  "extends": ["../../oxlint.base.json"],
  "plugins": ["typescript", "unicorn", "oxc", "import", "promise", "node"],
  "options": { "typeAware": true },
  "rules": {
    "no-console": "error",
    "typescript/return-await": ["error", "always"],
    "typescript/no-misused-promises": ["error", { "checksVoidReturn": false }]
  },
  "overrides": [{ "files": ["test/**"], "plugins": ["vitest"] }]
}
```

`apps/webapp/.oxlintrc.json`:

```json
{
  "extends": ["../../oxlint.base.json"],
  "plugins": ["typescript", "unicorn", "oxc", "import", "promise", "react", "jsx-a11y"],
  "options": { "typeAware": true },
  "ignorePatterns": ["src/api/generated/**", "src/routeTree.gen.ts"]
}
```

`.oxfmtrc.json` (repo root):

```json
{
  "printWidth": 120,
  "singleQuote": true,
  "semi": false,
  "trailingComma": "all",
  "sortPackageJson": false,
  "ignorePatterns": [
    "apps/webapp/src/api/generated/**",
    "apps/webapp/src/routeTree.gen.ts",
    "apps/webapp/openapi.yml",
    "**/migrations/**"
  ],
  "overrides": [{ "files": ["apps/messaging/**"], "options": { "semi": true } }]
}
```

Scripts: messaging `"lint": "oxlint src test"`, `"format": "oxfmt src test"`, `"format:check": "oxfmt --check src test"`. Webapp: `oxlint src`, `oxfmt src`, `oxfmt --check src`. CI runs `npm run lint` and `npm run format:check`.

Scope the format scripts to code folders. Plain `oxfmt --check` also formats YAML, JSON, Markdown, TOML and CSS, and sorts `package.json` keys by default. On `main` it flags 9 files in messaging (adds `README.md`, `docker-compose.yml`, `package.json`, `tsconfig.json`, `prisma/migrations/migration_lock.toml`) and, in webapp, the generated `openapi.yml`, `package.json` and `README.md`. CI would then fail after every `npm run api:schema`. With the scoped scripts, oxfmt flags 4 files in messaging and 26 in webapp (25 `.ts`/`.tsx` plus `src/patients/Patients.module.css`, 1 line). The extra `ignorePatterns` and `sortPackageJson: false` only protect editor format-on-save; they do not stop plain `oxfmt` from flagging READMEs and `tsconfig.json`. Tested in the worktree on `main`.

Why not port all 140 standard rules: most of the extra "standard" rules are style (29) and pedantic (20) choices. The base keeps oxlint's `correctness` group plus the rules that catch real bugs. This keeps one short config for both apps. Every lint config above was run on `main`; results are in section 3. The oxfmt config was tested in the worktree (not committed).

## 7. TypeScript 4.9 to current

Verified: messaging uses TypeScript **4.9.5** on `main` (`package.json` `^4.9.5`, `npx tsc -v`). Latest is 7.0.2.

I compiled messaging with each version (scratch install, `tsc -p . --noEmit`):

| TS | Result |
|---|---|
| 5.9.3 | Clean |
| 6.0.3 | Clean |
| 7.0.2 | Clean. Emitted JS differs only in export order. Build 0.14 s vs 1.07 s on 4.9. |

The blocker for TS 7 is not our code. TS 7's npm package has no classic JS API (`require('typescript').transpileModule` is `undefined`; only `unstable/*` exports). Two tools need that API:

- `@typescript-eslint` 5: goes away with the oxlint move.
- `ts-node-dev` (the `dev` script): breaks. Its last release was 2022. Replace with `tsx watch src/index.ts`. Node's built-in type stripping will not work: three classes use constructor parameter properties (`constructor(private readonly db: ...)`).

Vitest does not use `tsc`, so tests are not affected.

**Recommendation: separate PR, after the lint move.**

- #299 already gets messaging to 5.9.3.
- The lint move removes `@typescript-eslint`, the main thing pinning the old TS API.
- The TS 7 PR then only touches `typescript`, swaps `ts-node-dev` for `tsx`, and needs a runtime check (`npm run dev`, Docker build). Mixing that with lint changes makes a failure harder to trace.
- Both apps on TS 7 means the type-aware linter (also TS 7) and `tsc` agree.

## 8. Migration steps

Each PR must stay under 500 changed lines and 19 files (lock files exempt). Estimates assume #299 is merged.

| # | PR | Files | Lines (est.) |
|---|---|---|---|
| 1 | **messaging: ESLint to oxlint.** Add `oxlint.base.json`, `apps/messaging/.oxlintrc.json`. Add `oxlint` + `oxlint-tsgolint`, remove 6 ESLint packages. Change `lint` script to `oxlint src test`, drop `lint:fix` or make it `oxlint --fix src test`. Delete `.eslintrc.js`. Fix the 5 test findings. Update FEATURES.md. | ~8 | ~120 |
| 2 | **webapp: use the shared config + type-aware.** Add `apps/webapp/.oxlintrc.json`, add `oxlint-tsgolint`, simplify `lint` script, fix the 7 findings. | ~9 | ~60 |
| 3 | **oxfmt setup + messaging format.** Root `.oxfmtrc.json`, `oxfmt` in both apps, `format`/`format:check` scripts, delete `apps/messaging/.prettierrc`, reformat messaging (4 files), add `format:check` to the messaging CI job. | ~10 | ~70 |
| 4 | **webapp format, part 1:** `agenda/`, `api/`, `components/`, `dental-plans/` (13 files). Formatting only. | 13 | ~220 |
| 5 | **webapp format, part 2:** the other 12 `.ts`/`.tsx` files, `Patients.module.css` (1 line), and add `format:check` to the webapp CI job. | 15 | ~200 |
| 6 | **messaging: TypeScript 7.** Bump `typescript` to 7.x, swap `ts-node-dev` for `tsx`. Check `npm run dev`, `npm run build`, Docker build. | ~3 | ~15 |

Notes:

- PRs 1 and 3 can go in either order. PRs 4 and 5 need 3. PR 6 needs 1.
- Add a `.git-blame-ignore-revs` entry for PRs 3-5 so formatting commits do not clutter blame.

## Open questions

- Semicolons: I kept each app's current style to keep the diff small. Unify later only if you want one style (3 extra PRs).
- Width 120 was chosen because it changes the fewest files. Webapp has never been formatted, so any width is a choice.
- I did not run the proposed config on #299's branch, so whether `checksVoidReturn: false` can go is not verified.
