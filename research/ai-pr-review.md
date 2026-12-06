# AI PR review: CodeRabbit or self-hosted PR-Agent?

Research for issue #296. Researched 2026-12-05 by Claude (AI agent) on André's behalf.

## Short answer

- **Fit: yes, for CodeRabbit.** André confirmed on 2026-12-05 that the "no cloud LLM providers" rule applies to the app only; the code repo may use cloud LLMs (section 1).
- **Recommended tool: CodeRabbit** (free on public repos, V2 `.coderabbit.yaml`, `chill` profile). It reads `AGENTS.md` and `CLAUDE.md` on its own, and can be told to read `GLOSSARY.md`.
- **Footgun:** the repo has 3 stars. CodeRabbit does **not** auto-review public repos with fewer than 10 stars. Someone must comment `@coderabbitai review` on each PR. Agents can do that when they mark a PR ready.
- **PR-Agent on the home box: possible, not as good.** It is still maintained (MIT, v0.51.0 on 2026-11-30), but the models that fit the box are small (3B active). PR-Agent's own docs call local models better for "experimentation" than production review. It also needs a network path from GitHub to the box (Tailscale in the workflow is the cleanest).
- **Overlap with Claude `/code-review`:** large on bug-finding. The gain from CodeRabbit is a reviewer that is *not* the same model family that wrote the PR, plus built-in linters and `AGENTS.md` rule checks on every PR.

## 1. Does the "no cloud LLM" rule cover code review?

### Where the rule is written

The exact rule is **not in any repo file**. It lives in the wayfinding map, [issue #191](https://github.com/andreroggeri/agendaodonto/issues/191), under "Notes":

> AI runs only on self-hosted models on the home AMD Ryzen AI Max+ 395 (128 GB). No cloud LLM providers; patient data never leaves the house.

Related lines that *are* in the repo:

| File | Wording | Scope |
|---|---|---|
| `PRODUCT.md`, principle 5 | "Patient data stays private. It never leaves her systems and never shows up in public places." | Patient data |
| `PRODUCT.md`, Evidence on Hand | "The repository is public, so nothing patient-related may appear in it." | The repo |
| `docs/specs/phase-1.md`, Legacy import | "Never commit or post patient data. Test against the private prod copy locally." | Commits, posts |
| Issue #191, Notes | "This repo is public: never post patient data in issues." | Issues |
| Issue #204 (research) | "All AI runs self-hosted on the home AMD Ryzen AI Max+ 395" | The AI features |

**Decision (André, 2026-12-05):** the rule is for the app only. The code repo can use cloud LLMs, the same way coding agents already do.

### Analysis (before the decision)

Arguments that the rule does **not** cover code review:

- The sentence sits next to the AI features (suggested replies, chatbot, card OCR) and gives its reason in the same line: "patient data never leaves the house". Its purpose is protecting patient data.
- CodeRabbit only reads what is on GitHub: code, PR text, comments. The repo is public. Everything it sees is already public.
- The repo already relies on a cloud LLM for code: the last 30 merged PRs were all written by Claude (their bodies say so). If the rule covered code, today's workflow would already break it.

Arguments that it **might**:

- The words "No cloud LLM providers" have no qualifier. Read literally, they cover any LLM use in the project.
- A review bot widens the set of places a slip could land. If an agent ever pastes a line of the legacy import report (it lists Patient names and phones) into a PR, CodeRabbit would also process it. But that text would already be public on GitHub, which the existing rules forbid anyway.

**Suggested resolution:** if André agrees, add one line to the rule so it is not re-asked: "Dev tooling on the public repo (coding agents, PR review) may use cloud LLMs; it only ever sees public code."

### Does the repo contain anything that looks like patient data?

Checked with `git ls-files` and `git grep` on `main` and the old history:

- No seed files, fixtures, SQL dumps or CSVs. The only old `.sql` with content is `backend/dependencies/init.sql` (`CREATE DATABASE dev-db;`).
- Test data uses invented names: "Paciente Teste", "Paciente Alfa", "Plano Teste", `dentist@example.com`, phones like `+5511900000000`.
- **One file looks real at a glance:** `apps/backend/tests/test_legacy_import.py` uses plain Brazilian names ("Ana Souza", "Bruno Lima", "José Alves") with realistic phone numbers (`11987654321`) to test duplicate merging. They read as invented (round patterns, one per letter A-G), but a reviewer bot may flag them as possible personal data. The starting config below tells it they are invented.

## 2. CodeRabbit

### Free tier for public repos (2026)

| Item | What the docs say |
|---|---|
| Price | Free, "Unlimited public repositories, no credit card required" ([plans](https://docs.coderabbit.ai/management/plans)) |
| Features | "Open-source projects receive Team features with no paid subscription required" ([plans](https://docs.coderabbit.ai/management/plans)) |
| PR reviews | 1-10 per developer per hour, by star count, also scoped per repo ([plans](https://docs.coderabbit.ai/management/plans)) |
| Files per review | 100-300, by "community and popularity" |
| **Auto review** | "For public repositories with less than 10 stars, CodeRabbit requires reviews to be triggered manually" ([plans](https://docs.coderabbit.ai/management/plans)) |

This repo has **3 stars**, so expect the low end: manual trigger, about 1 review per hour, ~100 files per review. About 32 PRs merged in the last month, so 1/hour is enough. The exact limit is not published; `@coderabbitai rate limit` on a PR shows it ([rate limits](https://docs.coderabbit.ai/management/rate-limits)).

### Data retention and training

- Model providers (OpenAI, Anthropic and others) process data "under such Third-Party AI Model Provider's zero data retention policy" ([MSA](https://www.coderabbit.ai/legal/msa); also in the [Terms of Service](https://coderabbit.ai/terms-of-service), updated 2026-04-20).
- "CodeRabbit does not retain your source code after a review completes" unless caching is on ([FAQ](https://www.coderabbit.ai/FAQ)).
- Caching is **on by default**. Cache expires after at most 7 days, is "never used for training", and is **not encrypted for OSS projects**. Turn it off with `reviews.disable_cache: true` ([caching](https://docs.coderabbit.ai/reference/caching)).
- Not training on review data is stated in the FAQ and a docs PR, not as a clear clause in the terms I read. Not fully verified.

For a public repo none of this changes much: the code is already public.

### Noise and tuning

Independent numbers are thin. Vendor-run benchmarks disagree:

- [Augment's benchmark](https://www.augmentcode.com/blog/we-benchmarked-7-ai-code-review-tools-on-real-world-prs-here-are-the-results) (Dec 2025, updated June 2026): CodeRabbit 36% precision, 43% recall. In plain words: about 2 of 3 comments are not real bugs.
- [Martian Code Review Bench](https://www.coderabbit.ai/blog/coderabbit-tops-martian-code-review-benchmark) (Feb 2026): CodeRabbit claimed the top F1 at 51.2%. Later snapshots put other tools ahead ([The New Stack](https://thenewstack.io/github-reviewbench-code-review/)).

So expect noise. The knobs that matter ([configuration reference](https://docs.coderabbit.ai/reference/configuration)):

| Knob | Default | Effect |
|---|---|---|
| `reviews.profile` | `chill` | `quiet` posts only the most important comments inline; `assertive` posts more |
| `reviews.path_filters` | none | Skip generated files (`!**/migrations/**`) |
| `reviews.path_instructions` | none | Per-path guidance |
| `reviews.tools.<tool>.enabled` | all on | Turn off noisy linters one by one |
| `reviews.high_level_summary`, `poem`, `sequence_diagrams`, `changed_files_summary` | mostly on | Walkthrough clutter |
| `reviews.auto_review.drafts` | `false` | Draft PRs skipped |
| `chat.auto_reply` | `true` | Replies in threads without a mention |

### Does it follow AGENTS.md and GLOSSARY.md?

Yes for `AGENTS.md` and `CLAUDE.md`, natively. Code guidelines read these by default: `**/AGENTS.md`, `**/CLAUDE.md`, `**/.claude/rules/**/*.md`, `.cursorrules`, Copilot instructions, and more ([code guidelines](https://docs.coderabbit.ai/knowledge-base/code-guidelines)). Note our `CLAUDE.md` is just `@AGENTS.md`; CodeRabbit reads `AGENTS.md` directly, so that is fine.

`GLOSSARY.md` is not a default. Add it under `knowledge_base.code_guidelines.filePatterns`; custom patterns add to the defaults. A file at the root applies to the whole repo. Do not put guideline files in `path_instructions`, or they get reviewed as code.

What it can and cannot check from `AGENTS.md`:
- "Update `FEATURES.md` in the same PR": yes, it can see a missing change.
- "Use GLOSSARY terms" (Appointment, not Schedule): yes, worth a path instruction.
- PR size cap: CI already enforces it. No need.

## 3. PR-Agent (self-hosted)

### License and maintenance

- **MIT**, 16.9k stars, not archived ([repo](https://github.com/The-PR-Agent/pr-agent)).
- **Maintained.** v0.51.0 on 2026-11-30, v0.50.0 on 2026-11-07, v0.49.0 on 2026-10-25; 100+ commits since September; last push 2026-12-05 ([releases](https://github.com/The-PR-Agent/pr-agent/releases)).
- **Ownership changed.** Qodo "donated PR-Agent to the open-source community". It is now "a community-maintained legacy project of Qodo", has its "first external maintainer", and is "in the process of being donated to an open-source foundation". The repo moved from `qodo-ai/pr-agent` to `The-PR-Agent/pr-agent`; docs moved to [docs.pr-agent.ai](https://docs.pr-agent.ai). Qodo's hosted product (formerly Qodo Merge) is separate.
- Risk: activity is good today, but its future depends on volunteers.

### Running it as a GitHub Action against llama.cpp

Docs: [GitHub install](https://docs.pr-agent.ai/installation/github/), [changing a model](https://docs.pr-agent.ai/usage-guide/changing_a_model/).

- Action: `the-pr-agent/pr-agent@main`. Config comes in through env vars like `config.model` and `github_action_config.auto_review`.
- For an OpenAI-compatible server: `config.model = "openai/<model-id>"`, `OPENAI__API_BASE`, `OPENAI__KEY`, `config.custom_model_max_tokens`, `config.fallback_models = []`. `config.duplicate_prompt_examples = true` helps small models produce valid structured output.
- For Qwen on llama.cpp, turn off thinking with `litellm.extra_body = {"chat_template_kwargs": {"enable_thinking": false}}`. `reasoning_effort` is only passed to models LiteLLM knows (or listed in `config.additional_reasoning_effort_models`).

### The network problem

GitHub-hosted runners cannot reach the home box. Options:

| Option | What it needs | Verdict |
|---|---|---|
| **Tailscale step in the workflow** | [`tailscale/github-action@v4`](https://github.com/tailscale/github-action) with an OAuth client and `tag:ci`; the runner joins the tailnet as an ephemeral node. ACL: `tag:ci` may reach only the llama-server port. `llama-server --api-key` on top. | **Best.** Nothing exposed to the internet. Needs a Tailscale tailnet at home. |
| Expose llama-server through the Cloudflare Tunnel | A public hostname plus `--api-key`, ideally Cloudflare Access with a service token | Works, but puts the AI box on the internet. The box will also serve patient data features later. Avoid. |
| Self-hosted runner at home | A runner in k3s or on the box | GitHub recommends self-hosted runners only for private repos: on a public repo a fork PR can run code on it ([GitHub hardening guide](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions#hardening-for-self-hosted-runners)). Avoid. |

### Realistic quality on the home box

From the [self-hosted LLM research (#204)](https://github.com/andreroggeri/agendaodonto/blob/research/self-hosted-llms/research/self-hosted-llms.md):

- **Qwen3.6-35B-A3B** or **Gemma 4 26B-A4B**: 3-4B active parameters, ~55-80 tok/s output, 150-1,100 tok/s prompt reading. A 20k-token diff plus context takes roughly 20 s to 2 min to read. Speed is fine.
- **gpt-oss-120b** also fits (~53 tok/s) but needs ~60 GB, competing with the AI features' models.
- Quality is the problem. These models were chosen for PT-BR chat, not code review. Commercial reviewers run frontier models with several passes and a filter step. PR-Agent does one pass with one prompt per tool. PR-Agent's docs say earlier tests found local models "better suited to experimentation and learning" (tested January 2025; newer models are better, but no 2026 numbers exist).
- No public benchmark covers PR-Agent with a local model. **Not verified on our PRs.** I could not run it: the home box is not reachable from where this research ran.

**Honest estimate:** PR-Agent + a 3B-active model will catch obvious slips (missing null checks, typos, unused code) and miss most of the subtle logic bugs, with more false alarms than CodeRabbit. It will not match CodeRabbit.

## 4. Overlap with Claude `/code-review` and existing workflows

What exists today:

- `.github/workflows/` has: `backend-pull-request.yml`, `webapp-pull-request.yml`, `messaging-pull-request.yml` (tests and lint), `codeql.yml`, `dependency-review.yml`, `pr-size.yml`. **No Claude or AI review workflow.** No other branch has one either.
- On the last 15 merged PRs, the only reviewer or commenter was André. No bot reviews.
- Claude reviews happen locally, if at all: `/code-review` runs in a Claude Code session on any plan ([docs](https://code.claude.com/docs/en/code-review)). The hosted Claude Code Review GitHub App needs a Team or Enterprise plan. `claude-code-action` in CI needs an API key.

Overlap:

| | Claude `/code-review` (local) | CodeRabbit |
|---|---|---|
| Finds logic bugs | Yes, strong | Yes |
| Follows `AGENTS.md` / `CLAUDE.md` | Yes | Yes (native) |
| Same model family that wrote the PR | **Yes** (correlated blind spots) | No (mixed models) |
| Runs linters (ruff, eslint, shellcheck...) | No | Yes, built in |
| Visible on the PR for André | Only if posted (`--comment`) | Always |
| Runs without an agent remembering | No | Yes, after the trigger comment |
| Cost | Plan usage | Free (public repo) |

**Takeaway:** keep `/code-review` where agents already use it before marking a PR ready. Add CodeRabbit as the independent check André sees on the PR. Do not add a third (PR-Agent) on top.

## 5. Recommendation

1. **CodeRabbit**, V2 config below, `chill` profile, cache off, generated files skipped.
2. Since auto review is off under 10 stars: add one line to `AGENTS.md` in the rollout PR: "After marking a PR ready, comment `@coderabbitai review`."
3. Trial for 2 weeks (~15 PRs). Keep it if at least 1 in 3 PRs gets a real finding and fewer than half of its comments are noise. Otherwise switch `profile` to `quiet` for another week, then decide.
4. **If André rules that the "no cloud LLM" line covers code review:** use PR-Agent with Tailscale + Qwen3.6-35B-A3B as an experiment (config in section 7). Expect lower quality.

## 6. Starting config: `.coderabbit.yaml` (V2)

Not committed. Copy into the repo root in the rollout PR. Schema version 2 (no `version` key); V3 is newer but only for hosted GitHub Cloud reviews and moves path instructions into Markdown files ([configure](https://docs.coderabbit.ai/getting-started/configure-coderabbit)).

```yaml
# yaml-language-server: $schema=https://coderabbit.ai/integrations/schema.v2.json
language: en-US
early_access: false

reviews:
  profile: chill
  disable_cache: true
  high_level_summary: false     # agents already write the PR body
  poem: false
  sequence_diagrams: false
  changed_files_summary: false
  collapse_walkthrough: true
  review_status: true
  auto_review:
    enabled: true               # ignored while the repo has < 10 stars
    drafts: false
    ignore_title_keywords: ["research:"]
  path_filters:                 # mirrors .github/pr-size-exempt
    - "!**/package-lock.json"
    - "!**/uv.lock"
    - "!**/migrations/**"
    - "!apps/webapp/openapi.yml"
    - "!apps/webapp/src/api/generated/**"
    - "!**/routeTree.gen.ts"
    - "!**/*.snap"
  path_instructions:
    - path: "**/*"
      instructions: |
        Use GLOSSARY.md terms in code, UI copy and docs: Dentist, Patient,
        Appointment (never Schedule), Reminder, Reminder rule.
        Flag any real-looking patient data (names with phone numbers,
        card numbers, message text). The repo is public.
        Flag a feature change that does not update FEATURES.md.
    - path: "apps/backend/tests/test_legacy_import.py"
      instructions: |
        Names and phone numbers here are invented test data. Do not flag them.
    - path: "apps/backend/**"
      instructions: |
        Django 5.2 + DRF. Focus on correctness, query count, time zones
        (America/Sao_Paulo) and that a Reminder is never sent twice or late.
        Auth trusts the Remote-Email header; flag any endpoint that skips it
        or the service token.
    - path: "apps/messaging/**"
      instructions: |
        Baileys WhatsApp layer. A reference must never be sent twice.
        Flag unhandled promise rejections and lost messages on reconnect.
    - path: "apps/webapp/**"
      instructions: |
        React + Mantine + TanStack Query (Orval hooks). UI text is pt-BR.
        Tests use MSW for HTTP; flag tests that mock our own modules.
  tools:
    languagetool:
      enabled: false            # noisy on pt-BR UI strings
    markdownlint:
      enabled: false

chat:
  auto_reply: false             # reply only when mentioned

knowledge_base:
  code_guidelines:
    enabled: true
    filePatterns:               # added to the defaults (AGENTS.md, CLAUDE.md, ...)
      - "GLOSSARY.md"
```

## 7. Fallback config: PR-Agent on the home box

Only if André picks the self-hosted path. `.github/workflows/pr-agent.yml`, not committed:

```yaml
name: PR-Agent
on:
  pull_request:
    types: [opened, reopened, ready_for_review]
  issue_comment:

jobs:
  pr_agent:
    if: ${{ github.event.sender.type != 'Bot' && !github.event.pull_request.head.repo.fork }}
    runs-on: ubuntu-latest
    permissions:
      contents: read
      issues: write
      pull-requests: write
    steps:
      - uses: tailscale/github-action@v4
        with:
          oauth-client-id: ${{ secrets.TS_OAUTH_CLIENT_ID }}
          oauth-secret: ${{ secrets.TS_OAUTH_SECRET }}
          tags: tag:ci
      - uses: the-pr-agent/pr-agent@main   # pin to a release SHA in practice
        env:
          GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          OPENAI__API_BASE: http://ai-box:8001/v1   # tailnet name of the box
          OPENAI__KEY: ${{ secrets.LLAMA_API_KEY }}
          config.model: openai/qwen3.6-35b-a3b
          config.fallback_models: '[]'
          config.custom_model_max_tokens: "65536"
          config.duplicate_prompt_examples: "true"
          litellm.extra_body: '{"chat_template_kwargs": {"enable_thinking": false}}'
          pr_reviewer.num_max_findings: "5"
          github_action_config.auto_review: "true"
          github_action_config.auto_describe: "false"
          github_action_config.auto_improve: "false"
```

Tailscale ACL: allow `tag:ci` to reach only `ai-box:8001`. Start `llama-server` with `--api-key-file`.

## Open questions

1. ~~Does "No cloud LLM providers" cover dev tooling on public code?~~ Answered: no, it is for the app only (André, 2026-12-05).
2. Exact CodeRabbit rate limit at 3 stars. Check with `@coderabbitai rate limit` after install.
3. Real noise level on our PRs. Only the 2-week trial will tell.
4. PR-Agent quality with Qwen3.6-35B-A3B was not tested. If the self-hosted path is picked, run it on 5 past PRs that had known bugs before wiring it into CI.
