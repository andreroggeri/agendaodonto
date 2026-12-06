# Quality check on new code: is SonarQube Cloud worth it?

Research for issue #298. Researched 2026-12-05 by Claude (AI agent) on André's behalf.

Assumes the sibling research lands: Ruff (#291), ty (#292), Knip (#293) and oxlint (#294) are in place. The question is what a quality gate adds on top of them.

## Short answer

- **Fit: no, not now.** SonarQube Cloud works for this repo, but it costs more than it gives at our size. Our code is already clean on the things it would check (numbers in section 3). The Free plan also cannot change the pass/fail rules and does not analyse stacked PRs.
- **The real gap is coverage on new code.** No app measures coverage today. That is the one thing worth gating now.
- **Recommended:** a small open-source gate that runs inside our existing GitHub Actions jobs, with no account and no data leaving CI:
  - **diff-cover** for coverage on changed lines (all three apps),
  - **Fallow** (TypeScript) for new duplicate blocks and hard-to-read functions,
  - **complexipy** (Python) for hard-to-read functions,
  - **jscpd** as a repo-wide duplication net (Python and TypeScript, across apps).
- **Thresholds (new code):** coverage of changed lines ≥ 80%; no new function with cognitive complexity > 15; no new TypeScript duplicate block; repo-wide duplication ≤ 1% (catches Python copies). Coverage and complexity match Sonar's default gate, so moving to Sonar later is easy.
- **Every PR, stacked ones too:** the checks run on all PRs and compare against the PR's real base branch, the way `pr-size.yml` does.
- **Security scanning is a separate gap.** Today nothing scans for security issues (CodeQL has not run since 2023, see #297). Choosing the local gate over Sonar is only fine if #297 lands.
- **Sonar's MCP server** is acceptable if we ever use Sonar: telemetry is anonymous, has no source code, and turns off with `TELEMETRY_DISABLED=true`. But agents do not need it with the local gate: they run the same commands as CI.
- **Revisit Sonar** if the code grows a lot, or if we want a hosted dashboard and security hotspot review. Apply for the OSS plan then, not the Free plan.

## 1. What Sonar adds on top of Ruff, ty, Knip and oxlint

| Check | Ruff / ty / Knip / oxlint | SonarQube Cloud adds |
|---|---|---|
| Lint rules, bugs, style | Yes (Ruff, oxlint) | Its own rule set; mostly overlaps |
| Types | Yes (ty, `tsc`) | No |
| Unused code and dependencies | Yes (Knip, Ruff) | Little |
| **Duplicate code** | No | Yes, per language, gated on new code |
| **Hard-to-read functions** (cognitive complexity) | Partial: Ruff `C901` and oxlint `complexity` count branches (cyclomatic), not readability | Yes, rule S3776, default limit 15 |
| **Coverage on new code** | No | Yes, gated, if CI uploads reports |
| **Security hotspots** | No | Yes, code that needs a human security review |
| Pass/fail gate on new code + PR comment | No | Yes |

So yes: Sonar mainly adds duplication, cognitive complexity, coverage on new code and hotspots, wrapped in one gate.

- The default gate "Sonar way" fails a PR when new code has coverage < 80%, duplication > 3%, any new bug/vulnerability, a maintainability rating below A, or an unreviewed hotspot. Coverage and duplication are skipped for changes under 20 lines. [Sonar docs: quality gates](https://docs.sonarsource.com/sonarqube-cloud/standards/managing-quality-gates/introduction-to-quality-gates)
- Cognitive complexity limit: [RSPEC-3776 (Python)](https://rules.sonarsource.com/python/RSPEC-3776/), [RSPEC-3776 (TypeScript)](https://rules.sonarsource.com/typescript/RSPEC-3776/).
- **Hotspots would fill a real gap today.** `.github/workflows/codeql.yml` exists but has had no runs since May 2023, and it covers JavaScript only. So right now nothing scans for security issues. Issue #297 (draft PR #306) proposes CodeQL default setup, which covers Python and TypeScript. Once that lands, CodeQL overlaps most of what hotspots give.

**Duplication across apps, a limit.** The issue worries about agents copying code across the three apps. No tool catches a Python function copied into TypeScript: duplication checks compare tokens within one language. The only cross-app case a tool can catch is TypeScript between `apps/webapp` and `apps/messaging`. With Sonar's monorepo setup (one Sonar project per app, see section 2) even that is missed, because each project is checked alone. A single jscpd run over `apps/` does catch it.

## 2. Free tier terms in 2026

From [Sonar docs: subscription plans](https://docs.sonarsource.com/sonarqube-cloud/administering-sonarcloud/managing-subscription/subscription-plans) and the [pricing page](https://www.sonarsource.com/plans-and-pricing/sonarcloud/):

| | Free plan | OSS plan |
|---|---|---|
| Public projects | Unlimited | Unlimited |
| Private code | Up to 50k lines | None allowed |
| Members | 5 | Unlimited |
| **Custom quality gates** | **No** (only built-in gates) | Yes |
| Branch analysis | Main branch only | Unlimited |
| **PR analysis** | **Only PRs that target `main`** | Unlimited |
| MCP server (cloud-hosted) | Included | Not listed |

What this means for us:

- Our repo is public and MIT-licensed, so it should qualify for the OSS plan. How to get it in 2026 (apply, or automatic) is **not verified**.
- On the Free plan we must use "Sonar way" as is. We could not, for example, lower coverage to 70% while we ramp up.
- AGENTS.md allows stacked PRs. A PR that targets another PR's branch gets **no** Sonar check on the Free plan.
- Coverage needs **CI-based analysis**. Sonar's zero-setup "automatic analysis" does not support coverage or monorepos. [Sonar docs: automatic analysis](https://docs.sonarsource.com/sonarqube-cloud/advanced-setup/automatic-analysis)
- Our three apps have separate workflows with path filters. The clean setup is the monorepo mode: three Sonar projects bound to one repo, each scanned from its own workflow. [Sonar docs: monorepo support](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/monorepo-support). Whether monorepo mode is in the Free plan is **not stated** in the docs.

## 3. How noisy would it be? Measured on our code

Code size (hand-written `.py`/`.ts`/`.tsx`, no generated client, migrations or route tree): about **10,400 lines**. Backend ~4,200, webapp ~4,900, messaging ~1,300. Every check below was really run on `main` at commit `bddeb01` on 2026-12-05.

### Duplication

`npx jscpd@5.4.3 apps --format python,typescript,tsx` (generated code, migrations and `node_modules` ignored):

| Setting | Files | Clones | Duplicated lines | % |
|---|---|---|---|---|
| ≥ 100 tokens (close to Sonar's default) | 98 | 1 | 9 | **0.09%** |
| ≥ 50 tokens, ≥ 5 lines (stricter) | 115 | 13 | 100 | 0.98% |

- At Sonar-like settings the only clone is inside one test file (`messaging/test/http.test.ts`).
- At the stricter setting, most clones are inside test files. The real one: the three form modals (`AppointmentFormModal`, `PatientFormModal`, `RuleFormModal`) share 6-13 line blocks.
- No clone crosses apps. No Python clones at all.
- Fallow (`npx fallow@3.53.0 dupes`) found 0 hand-written duplicates in messaging. In webapp all 270 flagged lines are in the generated API client (`src/api/generated/endpoints.ts`), which we would ignore.

### Hard-to-read functions (cognitive complexity, limit 15)

| App | Tool | Functions | Over 15 |
|---|---|---|---|
| backend | `uvx complexipy` 9.0.0 | 329 | **1**: `core/legacy_import.py` `build` (36) |
| webapp | `npx fallow@3.53.0 health` | 802 | **4**: `RuleForm` (27), `PatientForm` (17), `PhoneAgenda` (17), `parseApiErrors` (16) |
| messaging | `npx fallow@3.53.0 health` | 149 | **0** |

- Backend next highest after `build`: 10, 9, 9, 8. Everything else is low.
- Cross-check with `uvx radon cc` 6.0.1 (cyclomatic): average 2.6 (grade A). Only 4 backend blocks reach grade C or worse, the same import code and its tests.
- Fallow also flagged the generated `getHeaders` (20); it would be ignored.

**Verdict on noise:** low. A gate on new code would rarely fire, and when it does it points at real problems (the legacy import, the big form components). That cuts both ways: little noise, but also little that a hosted dashboard would add.

## 4. Feeding coverage from pytest and Vitest

**What the repo produces today: nothing.** No app has a coverage tool or report.

- `apps/backend/pyproject.toml`: `pytest` and `pytest-django`, no `pytest-cov`. CI runs `uv run pytest`.
- `apps/webapp` (Vitest 5, config in `vite.config.ts`) and `apps/messaging` (Vitest 4, `vitest.config.ts`): no `coverage` block, no `@vitest/coverage-v8`. CI runs `npm test`.

What each app needs (same for Sonar, Codecov, Qlty or diff-cover):

| App | Add | Report | Sonar property |
|---|---|---|---|
| backend | `pytest-cov` dev dependency; run `pytest --cov --cov-report=xml`; set `relative_files = true` under `[tool.coverage.run]` | `coverage.xml` (Cobertura) | `sonar.python.coverage.reportPaths` |
| webapp | `@vitest/coverage-v8`; `test.coverage: { provider: 'v8', reporter: ['lcov','json','text'] }` | `coverage/lcov.info` (+ `coverage-final.json` for Fallow) | `sonar.javascript.lcov.reportPaths` |
| messaging | same as webapp | `coverage/lcov.info` | same |

Sources: [Sonar docs: Python coverage](https://docs.sonarsource.com/sonarqube-cloud/enriching/test-coverage/python-test-coverage), [Sonar docs: JS/TS coverage](https://docs.sonarsource.com/sonarqube-cloud/enriching/test-coverage/javascript-typescript-test-coverage), [Vitest coverage docs](https://vitest.dev/guide/coverage).

Effort: small. One dev dependency and a few config lines per app. The extra Sonar work on top is a scanner step and a `sonar-project.properties` per app, plus a `SONAR_TOKEN` secret.

I did not run coverage on the apps (it needs dependency changes and Postgres for two apps), so there is no baseline number. The gate is on new code only, so a baseline is not needed to start.

## 5. The SonarQube MCP server

Facts ([GitHub: sonarqube-mcp-server](https://github.com/SonarSource/sonarqube-mcp-server), release 1.34.0, 2026-12-03):

- **License:** SONAR Source-Available License v1.0. Not open source: you may not build a competing product. The README says normal use with SonarQube "is a Non-Competitive Purpose and so is allowed". Our use is fine.
- **Telemetry: on by default.** It sends daily counts (days used, OS, versions, tool success/error counts) and, per tool call: tool name, calling agent name, duration, success, response size, and IDs for the organization, user and server. "No source code or IP address is collected." [telemetry sample](https://github.com/SonarSource/sonarqube-mcp-server/blob/master/telemetry-sample.md)
- **Turn off:** set the environment variable `TELEMETRY_DISABLED=true` in the MCP client config.
- **Tools:** read issues and change their status, quality gate status, files by coverage, duplications.
- **Token:** needs a Sonar user token (`SONARQUBE_TOKEN`). That token can also change issue status (mark as "won't fix"), so an agent could silence findings.

**Is it acceptable?** Yes, with telemetry off. No code or patient data goes out; the data is usage counts tied to a Sonar org ID. The license is not a problem for our use.

**Do we need it?** No. A public Sonar project shows its findings on the PR itself, and agents can read that with `gh`. With the recommended local gate there is nothing to fetch: agents run the same command as CI and read the output. If we adopt Sonar later, use a read-only token so agents cannot close findings.

## 6. Alternatives

| | SonarQube Cloud | Qlty CLI + Cloud | Fallow | Codecov | **Local gate (recommended)** |
|---|---|---|---|---|---|
| Duplication | Yes, per project | Yes (Python, TS) | TS/JS only | No | Fallow: new TS clones; jscpd: repo-wide net, Python + TS |
| Cognitive complexity | Yes | Yes | TS/JS only | No | complexipy (Py) + Fallow (TS) |
| Coverage on new code | Yes | Yes (diff coverage status) | No (reads coverage for risk scores) | Yes (patch status) | diff-cover |
| Security | Hotspots | Bundles bandit, trivy, osv | Opt-in candidates | No | None; relies on CodeQL from #297 |
| Gate on PR | Yes; fixed "Sonar way" on Free | Yes (Qlty Gate) | `fallow audit` exits 1 | Yes | Each tool exits 1 |
| Runs locally the same as CI | Partly (SonarQube for IDE) | CLI yes; gate is cloud | Yes | No | **Yes** |
| Account / data leaves CI | Yes | Yes for cloud gate | No | Yes | **No** |
| License | Proprietary SaaS; MCP source-available | CLI: BSL 1.1 (Fair Source), not open source | MIT | Proprietary SaaS (free for OSS) | MIT, MIT, MIT, Apache-2.0 |
| Telemetry | MCP: on by default | Not checked | Opt-in | n/a | None found |
| Free for us | Yes (Free or OSS plan) | Yes: unlimited public repos, 1,000 analysis min/month | Yes | Yes: public repos unlimited | Yes |

Sources: [Qlty pricing](https://qlty.sh/pricing), [Qlty CLI README and license](https://github.com/qltysh/qlty), [Qlty gates docs](https://docs.qlty.sh/cloud/gates), [Qlty coverage statuses](https://docs.qlty.sh/coverage/commit-statuses), [Fallow](https://github.com/fallow-rs/fallow) (MIT, "Telemetry is opt-in"), [Codecov pricing](https://about.codecov.io/pricing/), [diff-cover](https://github.com/Bachmann1234/diff_cover) (Apache-2.0, reads Cobertura and LCov, `--fail-under`), [complexipy](https://github.com/rohaquinlop/complexipy) (MIT; `--diff`, snapshot baseline), [jscpd](https://github.com/kucherenko/jscpd) (MIT).

Notes:

- The issue calls Qlty CLI open source. It is **BSL 1.1** ("Fair Source"), free to use, turns open source later. I did not run Qlty: its install is a remote shell script.
- Fallow overlaps Knip on unused code. Use `fallow audit --only health,dupes` so the two do not fight.
- Codecov covers only coverage. It would be the pick if we wanted a hosted coverage page and PR comment; diff-cover gives the same pass/fail without an account.

## 7. Recommendation

Use the local gate. Do not adopt SonarQube Cloud now.

Why:

1. The checks Sonar adds find almost nothing today (0.09% duplication, 5 complex functions in 10k lines). A hosted dashboard is not worth a third-party account, three Sonar projects and a token.
2. The Free plan fixes the gate and skips stacked PRs. The OSS plan fixes both, but its sign-up is unverified. The local gate runs on every PR against its real base (section 8).
3. Agents work best when the check is a command they can run locally. All four tools are.
4. Security hotspots are the one thing we would lose. Today that is a real loss: nothing scans for security issues. This reason only holds once #297 lands (CodeQL default setup for Python and TypeScript). If #297 is dropped, Sonar's hotspots become a stronger reason to pick Sonar.
5. The thresholds below mirror "Sonar way", so switching later changes tools, not rules.

## 8. Pass/fail thresholds (new code)

| Check | Tool | Fails when | Start |
|---|---|---|---|
| Coverage on changed lines | `diff-cover <report> --compare-branch="origin/$base" --fail-under=80` | Changed lines < 80% covered | Report-only 2 weeks, then fail |
| Cognitive complexity, Python | `complexipy . --max-complexity-allowed 15` with a snapshot of today's 1 offender | A new or changed function > 15 | Fail from day one |
| Complexity and new clones, TS | `fallow audit --only health,dupes --base "origin/$base"` with the config below | A new function > 15, or a new duplicate block, in this PR | Fail from day one |
| Duplicate code, repo-wide | `jscpd apps --min-tokens 100 --threshold 1` (generated code, migrations ignored) | Total duplication > 1% | Fail from day one (today 0.09%) |

Fallow config, per TS app (`.fallowrc.json`):

```json
{
  "rules": { "introduced-clone-group": "error" },
  "health": { "maxCognitive": 15, "maxCrap": 0 },
  "ignorePatterns": ["src/api/generated/**", "src/routeTree.gen.ts"]
}
```

I checked this on a throwaway clone with Fallow 3.53.0. I copied `AppointmentFormModal.tsx` into a new file and ran the audit against the commit before:

- Without the rule, `--only dupes` reports "3 clone groups (warn)" and **exits 0**. New copies do not fail by default.
- With `introduced-clone-group: error`, `--only dupes` fails: "✗ duplication: 2 clone groups", exit 1. `--only health` on the same change passes.
- Without coverage, Fallow guesses a "CRAP" risk score and fails small new components on it (a 9-complexity component scored 72, limit 30). `maxCrap: 0` turns that check off (per Fallow's config schema). Once coverage exists, pass `--coverage coverage/coverage-final.json` and use the default 30 instead.

Why these numbers:

- **80% coverage** is Sonar's default and common practice. The webapp tests are already MSW-based and broad, so this should be reachable. If small PRs fail on one or two uncovered lines, add a 20-changed-lines minimum (as Sonar does) in the CI step.
- **15** is Sonar's and Fallow's default cognitive limit. Only 5 functions break it today.
- **New TS clones fail outright** through Fallow. Python has no new-only duplication check among these tools, so jscpd's repo-wide limit is the net. At 1% it trips after about 100 duplicated lines; today we have 9. If Python copies become a problem, add a CI step that compares jscpd's clone count with the base branch.

**Every PR, against its real base.** The app workflows today only run on PRs to `main` (`pull_request: branches: [main]`). That would skip stacked PRs, the same gap as Sonar's Free plan. So:

- `quality.yml` triggers on all PRs (no `branches` filter).
- The three app workflows drop `branches: [main]` from `pull_request`, so tests and diff-cover run on stacked PRs too.
- Each check reads the base from the API, like `pr-size.yml` does, and checks out with `fetch-depth: 0`. For stacked PRs `github.base_ref` can be the stack's trunk instead of the PR's own base.

```yaml
- uses: actions/checkout@v4
  with: { fetch-depth: 0 }
- name: Find the PR's base
  if: github.event_name == 'pull_request'
  env: { GH_TOKEN: "${{ github.token }}", PR: "${{ github.event.pull_request.number }}" }
  run: |
    base="$(gh api "repos/${{ github.repository }}/pulls/$PR" --jq .base.ref)"
    git fetch --no-tags origin "$base"
    echo "base=$base" >> "$GITHUB_ENV"
- name: Coverage on changed lines
  if: github.event_name == 'pull_request'
  # backend: coverage.xml; webapp and messaging: coverage/lcov.info
  run: diff-cover coverage.xml --compare-branch="origin/$base" --fail-under=80
```

The app workflows also run on push to `main`, where there is no PR number. Both steps need `if: github.event_name == 'pull_request'`, or the base lookup fails and every merge to `main` goes red.

## 9. Rollout

Each step is a small PR under the size cap.

1. **Coverage reports.** Add `pytest-cov` (backend) and `@vitest/coverage-v8` (webapp, messaging); make CI write `coverage.xml` (backend) and, for Vitest, both the `lcov` and `json` reporters (`lcov.info` for diff-cover, `coverage-final.json` for Fallow's `--coverage`). No gate yet.
2. **Run on every PR.** Drop `branches: [main]` from the `pull_request` trigger of the three app workflows. Add the diff-cover step after tests, comparing against the PR's real base, report-only (`|| true`). Guard the base lookup and diff-cover with `if: github.event_name == 'pull_request'`, since these workflows also run on push to `main`.
3. **New `quality.yml` workflow** on all PRs: jscpd, complexipy (with snapshot), Fallow audit (`--only health,dupes`) for webapp and messaging. Failing.
4. **Turn the coverage gate on** (remove `|| true`). Make all checks required in branch protection (André does this).
5. **Document** the four commands in AGENTS.md so agents run them before opening a PR. Update FEATURES.md in the same PR.
6. **Later, optional:** refactor `legacy_import.build` and `RuleForm`, then drop the snapshot. Once coverage exists, give Fallow `--coverage` and remove `maxCrap: 0`.

## Open questions

- **OSS plan sign-up:** not verified how a repo gets Sonar's OSS plan in 2026. Only matters if we pick Sonar later.
- **Monorepo mode on the Free plan:** docs do not say. Only matters if we pick Sonar.
- **Qlty CLI not run:** its installer is a remote script; numbers above come from jscpd, complexipy, radon and Fallow instead.
- **Security scanning:** the recommendation assumes #297 (CodeQL default setup) lands. If it does not, weigh Sonar's hotspots again.
- **No coverage baseline:** coverage was not run, because it needs dependency changes. The 2-week report-only step will show real numbers before the gate fails anything.
