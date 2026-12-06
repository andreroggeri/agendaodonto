# Security scanning: CodeQL default setup and Semgrep

Research for issue #297. Researched 2026-12-05 by Claude (AI agent) on André's behalf.

All GitHub facts below were read with `gh` (read-only). No setting was changed.

## Short answer

- **Fit: yes.** Switch to **CodeQL default setup with the "Extended" query suite** (`security-extended`). Delete `.github/workflows/codeql.yml`.
- **Why it stopped:** the weekly scan ran until 2023-05-23. Nothing landed on `main` after 2023-03-20 (UTC). GitHub disables scheduled workflows in public repos after 60 days without activity, and a disabled workflow runs on no trigger at all. The dates match that rule. The disable event itself is no longer visible (old runs are gone from the API).
- **Update: it runs again since today.** The old workflow was re-enabled on 2026-12-05 around 22:57 UTC (who did it is not visible). It has 14 green runs since then. But it scans **JavaScript/TypeScript only**, finds 0 alerts, and logs an error on every run: CodeQL Action v2 is deprecated. Python and GitHub Actions are not scanned.
- **Coverage:** CodeQL models Django, DRF, Express and React. It does **not** model Hono (PR #299), so the messaging service gets weaker coverage after that PR. GitHub Actions workflows are scanned automatically by default setup.
- **Semgrep CE:** not needed in CI now. A real run on the repo (660 rules) found 33 findings, 0 real code bugs in app code. Its useful output is CI/Docker hardening. Run it by hand once in a while instead.
- **Also:** secret scanning and push protection are **off**. They are free for public repos. Turn them on in the same pass.

## 1. Why did the workflow stop running?

### Evidence

| Fact | Source |
|---|---|
| Default branch is `main`. The workflow triggers on push/PR to `main` and `cron: '34 6 * * 2'` (Tuesdays 06:34 UTC). Triggers were never wrong. | `gh api repos/.../agendaodonto`, `.github/workflows/codeql.yml` |
| 564 code scanning analyses in total. Monthly: 184 (Nov 2022), 208 (Dec 2022), then 41, 63, 20, 8, 8 (Jan-May 2023), then **none until 2026-12-05 22:58 UTC**. | `gh api .../code-scanning/analyses` |
| Last analyses before the gap: 2023-05-23 06:40 UTC, on `refs/heads/main`, both `/language:javascript` and `/language:python`. That is the Tuesday cron slot. | same |
| Last commit on `main` before the gap: 2023-03-20 01:20 UTC (2023-03-19 local time). Next ones: 2023-06-19, 2023-07-11, 2023-08-16, 2023-10-15... | `git log origin/main` |
| Pushes to `main` in June-October 2023 produced **no** analyses, even though the workflow has a `push` trigger. So the whole workflow was off, not just the schedule. | analyses vs git log |
| Every result count, ever, is 0. There are 0 open, 0 fixed and 0 dismissed alerts. | analyses, `.../code-scanning/alerts` |
| Current run numbers start at #277. Runs #1-#276 (2022-2023) no longer show in the API, so the disable event can't be read back. | `gh api .../actions/workflows/codeql.yml/runs` |

GitHub docs: "In a public repository, scheduled workflows are automatically disabled when no repository activity has occurred in 60 days." ([GitHub Docs: disabling and enabling a workflow](https://docs.github.com/en/actions/managing-workflow-runs-and-deployments/managing-workflow-runs/disabling-and-enabling-a-workflow)). 2023-03-20 + 60 days = 2023-05-19. The last scan was 2023-05-23, the next Tuesday slot. That matches. A workflow disabled this way stays off until someone re-enables it by hand, which explains why later pushes did not run it.

**Verdict:** auto-disabled for inactivity (high confidence, not 100% proven because the old run history is gone).

### What changed today

- 2026-12-05 22:00 UTC: PR #234 (`7af0ac6`) changed the matrix from `['javascript', 'python']` to `['javascript']`. So Python was dropped on purpose or by accident in that PR. The 8 pushes to `main` at that time did **not** run CodeQL.
- 22:52 UTC: issue #297 was filed. 22:57 UTC: first CodeQL run in 3.5 years (on PR #299). So the workflow was re-enabled between those times, most likely by hand. The API does not say who.
- Since then: 14 runs, all `success`, all JS only, all 0 results.
- Every run logs, as an error annotation: "CodeQL Action major versions v1 and v2 have been deprecated" ([changelog, 2025-01-10](https://github.blog/changelog/2025-01-10-code-scanning-codeql-action-v2-is-now-deprecated/)). It also warns that `actions/checkout@v3` and `codeql-action@v2` target Node 20 ([changelog, 2025-09-19](https://github.blog/changelog/2025-09-19-deprecation-of-node-20-on-github-actions-runners/)). It still works today because the action downloads the current CodeQL CLI (2.27.6). That can stop any time.
- The JS run does read `apps/webapp` (TypeScript files are extracted) and runs 89 queries (the `default` suite).
- `gh api .../code-scanning/default-setup` says `state: not-configured` and detects `actions, javascript-typescript, python`.

## 2. Default setup vs advanced setup

### What default setup does

- Runs on enablement, on pushes to the default branch and protected branches, on PRs to those branches (not forks), and weekly, as long as a push or PR scanned in the last 180 days. ([GitHub Docs: setup types](https://docs.github.com/en/code-security/concepts/code-scanning/setup-types))
- Picks languages from the repo. Here that is Python, JavaScript/TypeScript and GitHub Actions (confirmed by the API above).
- Free: requires GitHub Actions enabled and a public repo (or paid Code Security). ([GitHub Docs: configuring default setup](https://docs.github.com/en/code-security/code-scanning/enabling-code-scanning/configuring-default-setup-for-code-scanning)). Our repo is public, and runner minutes on public repos are free.
- No workflow file to maintain. GitHub keeps the action and CLI versions current. That is exactly what failed here (v2 actions, a matrix someone edited, a workflow that silently turned off).
- When you switch, GitHub disables the existing CodeQL workflow and blocks uploads from it. ([same page](https://docs.github.com/en/code-security/code-scanning/enabling-code-scanning/configuring-default-setup-for-code-scanning))

### What default setup can't do

- No own workflow: no custom build steps, no matrix, no custom schedule. ([setup types](https://docs.github.com/en/code-security/concepts/code-scanning/setup-types))
- `security-and-quality` suite is advanced-only. ([query suites](https://docs.github.com/en/code-security/code-scanning/managing-your-code-scanning-configuration/codeql-query-suites))
- Some tuning (extra query packs, path filters) needs a config file set through the `github-codeql-config-file` repo property, which is merged into the generated config. ([setup types](https://docs.github.com/en/code-security/concepts/code-scanning/setup-types)). Not needed for us now.

None of these matter for us: no compiled languages, no custom queries.

### Default vs Extended suite

| Suite | What it is | Default setup? |
|---|---|---|
| `default` | "highly precise and return few false positive" results | Yes |
| `security-extended` ("Extended" in the UI) | `default` "plus additional queries with slightly lower precision and severity" | Yes |
| `security-and-quality` | Extended plus code quality queries | No, advanced only |

Source: [CodeQL query suites](https://docs.github.com/en/code-security/code-scanning/managing-your-code-scanning-configuration/codeql-query-suites).

**Pick Extended.** The app stores patient data. The codebase is small (about 330k bytes TS, 150k bytes Python per `gh api .../languages`), so the extra alerts will be few and quick to triage. Cost is the same (free). If it gets noisy, switching back to Default is one click.

### PR checks

- Default setup adds a "CodeQL" check to PRs and annotates new alerts inline.
- To block merges, add a branch ruleset rule **"Require code scanning results"** with CodeQL as the tool. You pick thresholds per tool (security alerts: Critical / High or higher / Medium or higher / All). It works with default setup. ([GitHub Docs: set merge protection](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/manage-your-configuration/set-merge-protection))
- Today `main` has branch protection with **no** required checks (`required_status_checks.contexts: []`) and no rulesets.

## 3. Coverage for our stack

CodeQL framework list: [supported languages and frameworks](https://codeql.github.com/docs/codeql-overview/supported-languages-and-frameworks/).

| Part | Framework | CodeQL models it? | Notes |
|---|---|---|---|
| `apps/backend` | Django | Yes ("Django") | Taint from requests to SQL, commands, paths, redirects, templates. |
| `apps/backend` | Django REST framework | Yes ("djangorestframework") | Request data in DRF views counts as user input. |
| `apps/webapp` | React + TypeScript | Yes ("react") | XSS sinks like `dangerouslySetInnerHTML`, open redirects, client-side URL handling. |
| `apps/messaging` (on `main`) | Express | Yes ("express") | Full request-to-sink taint tracking. |
| `apps/messaging` (PR #299) | Hono | **No** | Not in the framework list. A search of `github/codeql` for "hono" found no models (legacy code search, so not fully verified). CodeQL will still run generic JS queries (hard-coded secrets, bad regex, insecure randomness, etc.) but will not treat Hono request data (`c.req`) as user input. |
| `.github/workflows` | GitHub Actions | Yes | GA since 2025-04-22. Default setup turns it on automatically when workflows exist. Finds script injection, missing `permissions`, unsafe inputs. ([changelog](https://github.blog/changelog/2025-04-22-github-actions-workflow-security-analysis-with-codeql-is-now-generally-available/)) |

**Hono gap, concrete failure mode:** after PR #299, if a route reads `c.req.param('x')` and passes it to a file path or a SQL string, CodeQL will likely not flag it. Express code would be flagged. Mitigation if it matters later: a CodeQL model pack for Hono (default setup supports model packs per [setup types](https://docs.github.com/en/code-security/concepts/code-scanning/setup-types); not tested for JS), or a small Semgrep rule. Not worth doing now: the messaging service is internal (only the backend calls it, with a token).

## 4. Semgrep Community Edition as a complement

### What CE is

- Free, open source, pattern-based. CE only does **intraprocedural** analysis (inside one function). Cross-function and cross-file taint need the paid Pro engine. ([Semgrep docs: Pro engine](https://docs.semgrep.dev/semgrep-code/semgrep-pro-engine-intro))
- So for "user input reaches a dangerous sink across files", CodeQL is much stronger. Semgrep CE is good at "this line/config looks wrong".

### Real run on this repo

Command (from `origin/main` at `bddeb01`, Semgrep 1.188.0, metrics off, output not committed):

```
uvx semgrep scan --metrics=off --config p/default --config p/django --config p/python \
  --config p/react --config p/typescript --config p/nodejsscan --config p/github-actions \
  --config p/dockerfile .
```

I used explicit rule packs instead of `--config auto`, because `auto` needs metrics on (it sends project info to Semgrep).

Result: **660 rules, 229 files, 33 findings, about 1-2 minutes on a laptop.**

| Rule | Count | Classification |
|---|---|---|
| `github-actions-mutable-action-tag` | 27 | True, hardening. Actions pinned to tags (`@v3`, `@v4`) not SHAs. Low risk for us; noisy. |
| `sqlalchemy-execute-raw-query` | 2 | **False positive.** `apps/backend/core/legacy_import.py` builds SQL from module constants and binds values as params. |
| `missing-user-entrypoint` | 1 | **True.** `apps/messaging/Dockerfile` (`FROM node:22`) has no `USER`, so the container runs as root. The backend Dockerfile already has `USER app`. |
| `missing-throttle-config` | 1 | True, low. DRF has no throttling in `settings.py`. Rate limiting could live at the proxy instead. |
| `dependabot-missing-cooldown` | 1 | Hardening suggestion for `.github/dependabot.yml`. |
| `uv-missing-dependency-cooldown` | 1 | Hardening suggestion for `apps/backend/pyproject.toml`. |

Per language: p/django, p/python, p/react and p/typescript found **nothing** in app code. The useful hits are infra: one root container, one missing throttle.

### CI setup, if wanted later

A job running the `semgrep/semgrep` container with `semgrep scan --config <packs> --sarif -o semgrep.sarif`, then `github/codeql-action/upload-sarif@v4`, puts results in the same Security tab ([Semgrep docs: CI](https://docs.semgrep.dev/deployment/add-semgrep-to-ci), not re-verified for 2026). Cost: one more workflow to keep current, and 27 pin warnings to fix or silence first.

**Recommendation: skip Semgrep in CI for now.** Fix the two real findings (root container, throttling decision) as normal work. Re-run Semgrep by hand before big releases. Reconsider if the Hono gap becomes a worry.

## 5. Recommended setup and steps

1. **PR: delete `.github/workflows/codeql.yml`.** One-file PR. Merge it first, so there is no window with two CodeQL configs. (Default setup would disable the workflow anyway, but the dead file confuses readers and keeps the v2 error alive until then.)
2. **Enable default setup, Extended suite.** Settings → Code security → Code scanning → CodeQL analysis → Set up → **Default** → Edit → languages: Python, JavaScript/TypeScript, GitHub Actions (all detected) → Query suite: **Extended** → Enable. Same thing via API:
   ```
   gh api -X PATCH repos/andreroggeri/agendaodonto/code-scanning/default-setup \
     -f state=configured -f query_suite=extended
   ```
3. **Wait for the first scan** (it starts on enablement). Triage the alerts. Expect a few from Extended. For Actions, the likely hit is missing `permissions:` in `backend-pull-request.yml`, `messaging-pull-request.yml` and `webapp-pull-request.yml` (the other three workflows set it). Do not expect alerts for old action versions like `checkout@v3`: CodeQL has no such query, and its unpinned-tag query skips GitHub-owned actions.
4. **Add merge protection:** a branch ruleset on `main` → "Require code scanning results" → tool CodeQL → security alerts **High or higher**, alerts **Errors**. Do this after step 3 is clean, so open PRs are not blocked by old findings.
5. **Turn on secret scanning and push protection** (Settings → Code security). Both are `disabled` today per `gh api repos/...` (`security_and_analysis`). Free on public repos.
6. Leave Dependabot security updates as is (already `enabled`).

Who: André (repo admin). Steps 2, 4 and 5 are settings changes; agents must not do them.

## Open questions

- Was dropping `python` from the matrix in PR #234 intended? Moot once default setup is on, since it picks Python up automatically.
- Who re-enabled the workflow today is not visible. It doesn't change the recommendation.
- CodeQL was not run locally (needs a 1.26 GB CLI bundle download). So I can't say how many alerts Extended will raise on Python and Actions. The first default setup scan will tell.
- Whether a JS model pack for Hono works with default setup was not tested.
