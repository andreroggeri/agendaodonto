# Features

What the app does, what is being built, and what might come later. Terms follow [`GLOSSARY.md`](GLOSSARY.md). Phase 1 spec: [`docs/specs/phase-1.md`](docs/specs/phase-1.md). Roadmap: [Map: Revive Agenda Odonto](https://github.com/andreroggeri/agendaodonto/issues/191).

**Statuses**

- **Built**: merged to `main`.
- **In progress**: has a branch or open PR.
- **Planned**: decided and scoped, not started.
- **Backlog**: wanted for a later phase, not scoped yet.
- **Ideas**: not decided. Worth remembering.
- **Dropped**: decided against.

One line per item: name, what it does, link. Move items between sections as their status changes.

## Built

- **Repo layout**: `apps/{webapp,backend,messaging}`, old Angular app and backend removed. ([#234](https://github.com/andreroggeri/agendaodonto/pull/234))
- **Backend skeleton**: Django 5.2, header auth (`Remote-Email`), service-token auth. ([#235](https://github.com/andreroggeri/agendaodonto/pull/235))
- **Webapp skeleton**: React app shell, top nav. ([#237](https://github.com/andreroggeri/agendaodonto/pull/237))
- **Dental plans**: list, create, edit. ([#238](https://github.com/andreroggeri/agendaodonto/pull/238))
- **Patients**: name, phone, sex, Dental plan, card number. ([#239](https://github.com/andreroggeri/agendaodonto/pull/239))
- **Agenda on laptop**: week calendar, today's cards, one-tap status. ([#240](https://github.com/andreroggeri/agendaodonto/pull/240))
- **Reminder rules and planning**: several rules, one Reminder per Appointment per rule, skipped if past due. ([#241](https://github.com/andreroggeri/agendaodonto/pull/241))
- **Rule change preview**: preview and confirm Reminder rule changes; deleted rules are soft-deleted. ([#242](https://github.com/andreroggeri/agendaodonto/pull/242))
- **PR size limit**: CI blocks PRs over 500 lines or 19 files, measured against each PR's own base. ([#246](https://github.com/andreroggeri/agendaodonto/pull/246), [#301](https://github.com/andreroggeri/agendaodonto/pull/301))
- **Agenda on phone**: week strip, day list and timetable. ([#221](https://github.com/andreroggeri/agendaodonto/issues/221), PRs [#260](https://github.com/andreroggeri/agendaodonto/pull/260), [#263](https://github.com/andreroggeri/agendaodonto/pull/263))
- **Messaging service**: old chatbot removed; send, receive and store messages; WhatsApp session API; wired into Docker and CI. ([#224](https://github.com/andreroggeri/agendaodonto/issues/224), PRs [#264](https://github.com/andreroggeri/agendaodonto/pull/264)–[#269](https://github.com/andreroggeri/agendaodonto/pull/269))
- **Legacy import tooling**: `import_legacy`, report, `verify_legacy_import`. Not yet run to matching counts against the prod copy. ([#227](https://github.com/andreroggeri/agendaodonto/issues/227), PRs [#261](https://github.com/andreroggeri/agendaodonto/pull/261), [#262](https://github.com/andreroggeri/agendaodonto/pull/262))
- **WhatsApp session in Postgres**: messaging keeps the WhatsApp login in its database, not on a volume. ([#283](https://github.com/andreroggeri/agendaodonto/pull/283))
- **Reminder sending**: Celery beat every 5 minutes, retries, result stored on each Reminder. ([#226](https://github.com/andreroggeri/agendaodonto/issues/226), PRs [#284](https://github.com/andreroggeri/agendaodonto/pull/284), [#287](https://github.com/andreroggeri/agendaodonto/pull/287))
- **WhatsApp page**: session status, QR code to pair, disconnect, banner when the session drops. ([#225](https://github.com/andreroggeri/agendaodonto/issues/225), PRs [#286](https://github.com/andreroggeri/agendaodonto/pull/286), [#290](https://github.com/andreroggeri/agendaodonto/pull/290))
- **Helm chart and image builds**: generic chart in `deploy/` (web, worker, beat, messaging, webapp, two CNPG DBs, Redis); each merge to `main` builds multi-arch images and publishes a dated release (`YYYY-MM-DD.N`). ([#228](https://github.com/andreroggeri/agendaodonto/issues/228), PRs [#285](https://github.com/andreroggeri/agendaodonto/pull/285), [#288](https://github.com/andreroggeri/agendaodonto/pull/288), [#289](https://github.com/andreroggeri/agendaodonto/pull/289))
- **Infra repo changes**: ArgoCD syncs `deploy/` from `main`; `agendaodonto.com` (`www` redirects), `api.` and `auth.` go through the Cloudflare Tunnel; login gate is a dedicated tinyauth backed by a dedicated Pocket ID on `id.agendaodonto.com`, letting only the Dentist through. ([#229](https://github.com/andreroggeri/agendaodonto/issues/229), commits in [andreroggeri/infrastructure](https://github.com/andreroggeri/infrastructure/compare/c68dbea...5204e85))
- **Backend type checking**: ty with `django-types`, checked in CI, return type inference on, stricter rules (missing type arguments, strict generic narrowing), Reminders, Appointments, Patients, Dental plans and Core annotated. ([#363](https://github.com/andreroggeri/agendaodonto/pull/363), [#371](https://github.com/andreroggeri/agendaodonto/pull/371), [#374](https://github.com/andreroggeri/agendaodonto/pull/374), [#375](https://github.com/andreroggeri/agendaodonto/pull/375), [#377](https://github.com/andreroggeri/agendaodonto/pull/377), [#379](https://github.com/andreroggeri/agendaodonto/pull/379), [#380](https://github.com/andreroggeri/agendaodonto/pull/380); re-landed in [#384](https://github.com/andreroggeri/agendaodonto/pull/384), [#385](https://github.com/andreroggeri/agendaodonto/pull/385), [#386](https://github.com/andreroggeri/agendaodonto/pull/386))
- **Feature list**: this file and the rule to keep it updated. ([#274](https://github.com/andreroggeri/agendaodonto/pull/274))
- **JS lint**: oxlint (type-aware) in messaging and webapp, with a shared base config. ([#330](https://github.com/andreroggeri/agendaodonto/issues/330), PR [#358](https://github.com/andreroggeri/agendaodonto/pull/358); [#331](https://github.com/andreroggeri/agendaodonto/issues/331), PR [#388](https://github.com/andreroggeri/agendaodonto/pull/388))
- **Git hooks**: Lefthook pre-commit and pre-push, Claude Code lint hook; Ruff and ty on backend files. ([#362](https://github.com/andreroggeri/agendaodonto/pull/362), [#373](https://github.com/andreroggeri/agendaodonto/pull/373))
- **Backend lint and format**: Ruff, checked in CI. ([#365](https://github.com/andreroggeri/agendaodonto/pull/365), re-landed in [#383](https://github.com/andreroggeri/agendaodonto/pull/383))
- **Dead code checks**: Knip in webapp and messaging CI. ([#328](https://github.com/andreroggeri/agendaodonto/issues/328), PR [#387](https://github.com/andreroggeri/agendaodonto/pull/387))
- **JS format**: oxfmt, one root config; messaging and webapp formatted and checked in CI. ([#332](https://github.com/andreroggeri/agendaodonto/issues/332)–[#334](https://github.com/andreroggeri/agendaodonto/issues/334), PRs [#387](https://github.com/andreroggeri/agendaodonto/pull/387), [#389](https://github.com/andreroggeri/agendaodonto/pull/389), [#390](https://github.com/andreroggeri/agendaodonto/pull/390))
- **Messaging on TypeScript 7**: `tsc` 7 (same as the type-aware linter); `npm run dev` uses `tsx watch` instead of `ts-node-dev`. ([#335](https://github.com/andreroggeri/agendaodonto/issues/335), PR [#387](https://github.com/andreroggeri/agendaodonto/pull/387))

## In progress

- **Clinic availability settings**: working hours per weekday, time off (ausências) and free-text scheduling rules; backend API first, `Configurações` sections and greyed Agenda times next. ([#470](https://github.com/andreroggeri/agendaodonto/issues/470))
- **Unused Python dependencies**: deptry in backend CI flags unused Python dependencies. ([#329](https://github.com/andreroggeri/agendaodonto/issues/329), PR [#356](https://github.com/andreroggeri/agendaodonto/pull/356))
- **Quality check on new code**: CI fails a PR that adds a complex function (cognitive complexity over 15) or duplicate code. ([#350](https://github.com/andreroggeri/agendaodonto/issues/350))
- **Messaging on Hono**: the messaging HTTP API moves from Express to Hono, same contract, plus an OpenAPI spec at `/openapi.json`. ([#299](https://github.com/andreroggeri/agendaodonto/pull/299))
- **Security scanning**: CodeQL default setup. ([#355](https://github.com/andreroggeri/agendaodonto/pull/355))
- **Dependabot for every app**: weekly updates for messaging, webapp (npm), backend (uv) and GitHub Actions; dev tools grouped into one PR per app. (Refs [#317](https://github.com/andreroggeri/agendaodonto/issues/317))
- **Messaging runs as non-root**: the messaging container runs as the `node` user, not root. ([#346](https://github.com/andreroggeri/agendaodonto/issues/346))
- **Coverage reports**: backend, webapp and messaging CI write test coverage reports and print a summary; no minimum yet. ([#348](https://github.com/andreroggeri/agendaodonto/issues/348), PR [#372](https://github.com/andreroggeri/agendaodonto/pull/372))
- **Coverage on changed lines**: app CI runs on every PR, stacked ones too, and prints how much of the changed lines tests cover (target 80%, report-only for now). ([#349](https://github.com/andreroggeri/agendaodonto/issues/349))
- **Signed-in User's name**: the header shows the User's name from tinyauth's `Remote-Name` (email if none). ([#353](https://github.com/andreroggeri/agendaodonto/pull/353))
- **AI setup**: Django AI client foundation, logical model slots, dedicated Celery `ai` worker, and `NetworkPolicy` isolation. ([#205](https://github.com/andreroggeri/agendaodonto/issues/205), [#232](https://github.com/andreroggeri/agendaodonto/issues/232), [#406](https://github.com/andreroggeri/agendaodonto/issues/406))
- **WhatsApp conversation ingest**: normalized 1:1 conversations and messages in Django, service-token ingest from messaging, and outbound reply sending. ([#407](https://github.com/andreroggeri/agendaodonto/issues/407))
- **Clinic inbox (`Mensagens`)**: Dentist-authenticated inbox API and web UI for 1:1 WhatsApp conversations, shared-phone Patient context, mute toggle, manual replies, voice-note transcripts/retry, and deep-links from Agenda and Patients. ([#408](https://github.com/andreroggeri/agendaodonto/issues/408))
- **Voice-note transcription**: local `whisper.cpp` transcription for live incoming WhatsApp audio messages, with transient audio fetch and manual retry. ([#409](https://github.com/andreroggeri/agendaodonto/issues/409))
- **Insurance card capture**: live incoming photos are stored privately (30-day cleanup), read with RapidOCR plus one vision call, matched to a Patient, and saved as a pending card read; review API (photo, Salvar to the matched, a picked or a new Patient with edited values, Ignorar; current vs new values, expired and unreadable warnings, "já cadastrado" auto-save, Tentar novamente for a failed read, pending reads count as awaiting reply) and the "Carteirinha detectada" review card in Mensagens (Editar, current vs new values, warnings, "já cadastrado" note, picking or creating a plan read as "outra", Tentar novamente for a failed read) in progress; a finished read starts a suggested reply that knows the card arrived. ([#208](https://github.com/andreroggeri/agendaodonto/issues/208), [#475](https://github.com/andreroggeri/agendaodonto/issues/475), [#476](https://github.com/andreroggeri/agendaodonto/issues/476), [#477](https://github.com/andreroggeri/agendaodonto/issues/477), [#478](https://github.com/andreroggeri/agendaodonto/issues/478), [#479](https://github.com/andreroggeri/agendaodonto/issues/479), [#480](https://github.com/andreroggeri/agendaodonto/issues/480), [#481](https://github.com/andreroggeri/agendaodonto/issues/481), [#482](https://github.com/andreroggeri/agendaodonto/issues/482))
- **Style corpus & Clinic FAQ settings**: pgvector style-example indexing, live Dentist-reply capture, `bootstrap_style_corpus` command, and editable Clinic FAQ / reply style settings. ([#410](https://github.com/andreroggeri/agendaodonto/issues/410))
- **AI suggested replies**: draft WhatsApp replies in the Dentist's style, with automatic and on-demand generation, deterministic style checks, and send, edit, and dismiss outcomes tracked by the inbox API. ([#206](https://github.com/andreroggeri/agendaodonto/issues/206), [#411](https://github.com/andreroggeri/agendaodonto/issues/411))
- **Patient birth date**: optional birth date on each Patient, not in the future; API and Patients screen. ([#474](https://github.com/andreroggeri/agendaodonto/issues/474))
- **Suggested replies in `Mensagens`**: review, edit, send, regenerate or dismiss drafts and edit the Clinic FAQ and reply style in Settings. ([#412](https://github.com/andreroggeri/agendaodonto/issues/412))
- **Lockdown, backups, monitoring**: NetworkPolicy so only Traefik and messaging reach Django, pods pinned to home nodes, nightly restic `pg_dump` of both DBs, `/health/whatsapp/` and backup pushes for Uptime Kuma. ([#230](https://github.com/andreroggeri/agendaodonto/issues/230))

## Planned

Rest of Phase 1.

- **Cutover**: final import, re-pair WhatsApp, Dentist sign-off, remove from Dokku. ([#231](https://github.com/andreroggeri/agendaodonto/issues/231))

## Backlog

Later phases. Each has a decision ticket.

- **Scheduling from conversations**: suggest Appointments from WhatsApp messages. ([#207](https://github.com/andreroggeri/agendaodonto/issues/207))
- **Assistant chatbot**: answers Patients on WhatsApp. ([#210](https://github.com/andreroggeri/agendaodonto/issues/210))
- **Patient records**: clinical records with signed documents. ([#211](https://github.com/andreroggeri/agendaodonto/issues/211))
- **Exam and x-ray files**: storage, encryption, backups. ([#212](https://github.com/andreroggeri/agendaodonto/issues/212))
- **Per-patient finance**. ([#213](https://github.com/andreroggeri/agendaodonto/issues/213))
- **Dental plan card checks (TISS)**: needs access from AMIL and Interodonto. ([#218](https://github.com/andreroggeri/agendaodonto/issues/218))
- **Stats view**: attendance and no-show numbers.

## Ideas

- _None yet._

## Dropped

- **More than one dentist or clinic.** Built for one practice.
- **Other user roles** (receptionist, admin). One user only.
- **Official WhatsApp Business API.** Uses Baileys instead.
- **Old chatbot button replies.** Patient replies never change Appointment status.
- **Old finance and treatment requests.** Not carried into Phase 1.
