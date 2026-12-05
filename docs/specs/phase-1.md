# Phase 1 spec: Reminders working again

_Drafted by Claude, an AI agent, on André's behalf. Source: the [Revive Agenda Odonto map](https://github.com/andreroggeri/agendaodonto/issues/191). Each section links the ticket that holds the decision and its reasons._

## Goal

The Dentist can manage Patients, Appointments and Dental plans again, and Patients get WhatsApp Reminders before their Appointments. It runs on a React frontend and a new Django backend, behind the home login gate, on the home k3s cluster, with the old production data imported.

Phase 1 is done when the cutover is complete, the Dentist has signed off, and Reminders are going out.

Vocabulary follows [`GLOSSARY.md`](../../GLOSSARY.md): Dentist, Patient, Appointment, Reminder, Reminder rule. Never "Schedule".

## Scope

From [Which current features make it into Phase 1?](https://github.com/andreroggeri/agendaodonto/issues/194).

**In**
- **Patients**: name, phone, sex, Dental plan (optional), card number.
- **Appointments**: Patient, date and time, duration, status. The Dentist sets the status by hand: pending, confirmed, no-show, cancelled. Patient replies never change it.
- **Dental plans**: a simple list (name).
- **Reminder rules**: several, set on the Settings page. Each has a lead time ("24h before") and its own message text.
- **Reminders**: one per Appointment per Reminder rule, sent over WhatsApp.
- **WhatsApp page**: session status, QR code to pair, disconnect.

**Screens:** Agenda (Appointments), Patients, Dental plans, Settings, WhatsApp. Nothing else.

**Out (later phases):** Treatment requests, Finance, charts and stats, patient records, AI replies, the chatbot. Also out: more than one dentist, other user roles, the official WhatsApp Business API, any stopgap fix of the old system.

## Reminder behaviour

- **Planning.** Each Appointment gets one Reminder per Reminder rule, due at `Appointment start − rule lead time`.
- **Never send late.** If a Reminder's due time has already passed when it is planned, it is marked **skipped**.
- **Placeholders** in the message text: `{nome}` (Patient name), `{data}` (date), `{hora}` (time). Timezone is `America/Sao_Paulo`.
- **Changing a rule** re-plans unsent Reminders for future Appointments. Before saving, the page shows a preview of what changes ("12 rescheduled, 3 cancelled, 2 skipped") and the Dentist confirms. **Deleting a rule** cancels its unsent Reminders.
- **Appointment edits:**
  - Moved to a new time → unsent Reminders are re-planned (skipped if now past due).
  - Set to cancelled → unsent Reminders are cancelled. Set back to pending/confirmed → re-planned.
  - Set to no-show → no change.
  - Created closer than a rule's lead time → that Reminder is skipped.
- **Sending.** A Celery beat job runs every 5 minutes (one beat pod). It sends every due, unsent Reminder. After an outage, a Reminder is sent late **only if its Appointment is still in the future**; otherwise it is skipped. Celery retries failures.
- **Result** stored on each Reminder and shown in the UI: planned, sent, no WhatsApp, failed, skipped, cancelled.

Sources: [scope](https://github.com/andreroggeri/agendaodonto/issues/194), [deployment](https://github.com/andreroggeri/agendaodonto/issues/198) (beat sweep), [messaging](https://github.com/andreroggeri/agendaodonto/issues/192) (Celery retries).

## Architecture

### Repo layout

From [Frontend stack](https://github.com/andreroggeri/agendaodonto/issues/195).

```
apps/
  webapp/      React SPA (replaces the Angular app, which is deleted)
  backend/     new Django project (replaces backend/, which is deleted)
  messaging/   Baileys service (renamed from chatbot/)
scripts/
deploy/        Helm chart
docs/
```

No `packages/`, no monorepo tool. Git history keeps the old code.

### Backend

- **New Django 5.2 LTS project on Python 3.13**, not an in-place upgrade. The schema is fresh (see Data migration), so the 3.2 → 4.2 → 5.2 hops from the [upgrade research](https://github.com/andreroggeri/agendaodonto/issues/193) are skipped. Only the kept features are ported.
- **Dependencies:** DRF, django-filter, django-cors-headers, whitenoise, drf-spectacular (OpenAPI 3), psycopg 3, Celery + Redis, gunicorn, requests, phonenumbers (E.164). No djoser, guardian, pyfcm, pytz, crispy-forms, bcrypt, six, python-dotenv. Use `zoneinfo`, `STORAGES`, `DEFAULT_AUTO_FIELD`.
- **Tests:** pytest-django.
- **Processes:** web (gunicorn), Celery worker, Celery beat. Migrations run as a Helm hook.
- **Database:** PostgreSQL 16 (CloudNativePG).

### Auth

From [Auth gate](https://github.com/andreroggeri/agendaodonto/issues/196).

- tinyauth sits in front of the webapp and the API, with Pocket ID (passkeys) as its login. Its allowlist (the Dentist, André) is the only access control.
- **Django has no login of its own.** It trusts tinyauth's `Remote-Email` header for any user tinyauth admits, and creates that user on their first request. Every user is a superuser and all see the same practice. Django admin uses the same header.
- Footgun: Django accepts any email in the header, so anyone who reaches Django without the proxy has full access. NetworkPolicy must make Django reachable only from Traefik and messaging.
- **Messaging → Django** goes over the internal network with a shared service token, accepted only on the internal endpoints.
- **Expired login:** the SPA's API client treats a redirect (`redirect: 'manual'`) or a 401 as "logged out" and reloads the page; tinyauth then shows its login.
- Django allows CORS with credentials from the webapp origin.

### Messaging service

From [Messaging service](https://github.com/andreroggeri/agendaodonto/issues/192).

- Baileys, stripped to a WhatsApp layer: send, receive, store. The old button auto-reply flows are removed.
- **Django → messaging:** `POST /messages {phone, message, reference}` with a shared token. Response tells Django sent / no WhatsApp / failed. `reference` is the Reminder id: messaging claims it in its own DB before sending, so a reference is never sent twice; a repeat returns the stored result (409 while still in progress).
- **Session:** owned by messaging, on a persistent volume. Exposes status, current QR code and logout to Django only. Django passes them to the WhatsApp page, and the app shows a banner when the session drops.
- **History:** full history sync is off in Phase 1. Store every live message plus the small batch WhatsApp sends on pairing in messaging's own database. Not used in Phase 1. A one-time full history pull (for the "talk like me" learning) is a separate, later feature that reuses the same storing code.
- Never exposed to the web.

### Frontend

From [Frontend stack](https://github.com/andreroggeri/agendaodonto/issues/195) and [Visual redesign](https://github.com/andreroggeri/agendaodonto/issues/202).

- Vite + TypeScript SPA, Portuguese only.
- TanStack Router (file-based, `src/routes/`), Orval → TanStack Query hooks from the drf-spectacular schema (one npm script), `@mantine/form` with DRF errors mapped to fields, Vitest + Testing Library. No end-to-end suite.
- Mantine v9, FullCalendar v7 (timegrid day/week, classic theme, pt-BR), lucide-react, Fraunces + Inter. Light theme only.
- **Layout D, "today first".** Laptop: top nav; Agenda shows today's cards (Próximo, then one-tap Confirmar / Faltou / Cancelar) beside the week calendar. Phone (≤768px): bottom tab bar, week strip with counts, Lista / Horários toggle, Ligar and WhatsApp buttons, floating "+", 44px tap targets.
- **Look: "Sálvia e terracota"** as in [`DESIGN.md`](../../DESIGN.md). Status colors are fixed across screens: pending ochre, confirmed deep green, no-show brick, cancelled warm gray.
- **Tokens:** `tokens.ts` is the only place colors, sizes, spacing, radius, shadow and breakpoints are defined. `theme.ts` builds the Mantine theme, the `--ao-*` CSS variables and the FullCalendar variables from it. Components never hard-code a hex value or pixel size.
- Reference: the throwaway [`prototype/ui-redesign`](https://github.com/andreroggeri/agendaodonto/tree/prototype/ui-redesign/apps/webapp-prototype) branch (`?variant=D`, style guide at `?variant=T`). Rewrite, don't copy.

## Data migration

From [Data migration](https://github.com/andreroggeri/agendaodonto/issues/199) and [production copy](https://github.com/andreroggeri/agendaodonto/issues/197).

- A one-off `import_legacy` management command reads a restored copy of the old dump into the new schema. It wipes and reloads, so it is safe to re-run.
- **Imported:**
  - All Patients from both old clinics, merged into the one practice with no marker.
  - Merge only exact duplicates (same normalized first name, last name and phone; 13 today). Move their Appointments to the kept Patient. Keep plan and card number if only one record has them; if both differ, keep the record with more Appointments. Phone is not identity (families share numbers). Near-duplicates go in the report.
  - Phones normalized to E.164. Unparseable numbers are imported raw and listed in the report, never fatal.
  - All Appointments. The 3 year-0024 dates get +2000 years and are listed in the report.
  - Dental plans as-is.
  - One seeded Reminder rule: 1 hour before, the old hard-coded text with the new placeholders.
- **Not imported:** Dentist and Clinic tables, Reminder history, Treatment requests, finance tables, Celery results, the auth token, the test Dentist (with their clinic, 1 Patient, 2 Appointments), the old messaging DB and Redis.
- **Report:** merges, near-duplicates, unparseable phones, fixed dates.
- **Verification script:** compares Patient count and Appointments per year with the source, minus what was dropped or merged.
- The old dump is kept encrypted in B2 for later phases.
- Never commit or post patient data. Test against the private prod copy locally.

## Deployment

From [Home deployment](https://github.com/andreroggeri/agendaodonto/issues/198).

- **Packaging:** Helm chart in `deploy/`, modeled on the paperless app in `andreroggeri/infrastructure`. GitHub Actions builds arm64 + amd64 images to GHCR (backend, messaging, webapp on nginx) and commits the new `sha-` tag to `deploy/values.yaml`. An ArgoCD Application scoped to this app syncs `deploy/`. A release is a merge to `main`.
- **Domains:** `agendaodonto.com` (webapp; `www` redirects), `api.agendaodonto.com`, `auth.agendaodonto.com` → Cloudflare Tunnel → Traefik → a dedicated tinyauth (cookie on `agendaodonto.com`, `TINYAUTH_AUTH_SECURECOOKIE=true`). Pocket ID is exposed publicly at its current hostname so existing passkeys keep working.
- **Lockdown:** NetworkPolicy: only Traefik and messaging reach Django; only Django reaches messaging. All pods and Longhorn replicas pinned to home nodes.
- **Data:** two CNPG clusters (app DB, messaging DB), one instance each; one Redis as Celery broker. No RabbitMQ.
- **Backups:** Longhorn nightly to B2 with the backup label on every volume (both DBs, WhatsApp session). Plus nightly `pg_dump` of both DBs through restic (encrypted) to B2: 30 daily, 12 monthly, yearly forever. Uptime Kuma push monitor. Restore test before go-live.
- **Monitoring:** Uptime Kuma → Telegram: Django health, WhatsApp session, backup push.
- **No staging.** Production plus local `docker compose`.
- **Infra repo changes (once):** ArgoCD + this Application, the second tinyauth, tunnel and DNS records (Pulumi), sealed secrets.

## Build plan

Each milestone is shippable and testable on its own. It becomes GitHub issues when building starts. Milestone 5 can run in parallel with 3 and 4 once the API schema from 2 exists.

1. **Repo and skeleton.** Move to `apps/{webapp,backend,messaging}`, delete the Angular app and old backend. New Django 5.2 project with settings, pytest-django, header auth (`Remote-Email`) and service-token auth, health endpoint, local `docker compose` (Postgres 16, Redis). Update CI workflows for the new paths.
2. **Models and API.** Patient, Appointment, Dental plan, Reminder rule, Reminder. DRF endpoints with filters, drf-spectacular schema. Reminder planning on Appointment create/edit and the rule-change preview + apply endpoints, with tests for every rule in "Reminder behaviour".
3. **Legacy import.** `import_legacy`, the report, and the verification script. Run against the private prod copy until counts match.
4. **Messaging and sending.** Strip messaging to send/receive/store, live messages plus the pairing batch into its own DB (full history sync off), `reference` dedupe on sends, session status/QR/logout endpoints. Django proxies them for the WhatsApp page. Celery beat sweep every 5 minutes with retries and result recording.
5. **React app.** `tokens.ts` + `theme.ts` first, Orval setup, the auth-expiry reload. Shared pieces: app shell (top nav / tab bar), status badge, Appointment card, week strip. Then screens: Agenda, Patients, Dental plans, Settings (Reminder rules with preview), WhatsApp.
6. **Deployment.** Helm chart, image builds and tag bump in CI, infra repo changes, NetworkPolicy, backups with restic, Uptime Kuma monitors, restore test.
7. **Cutover.** Final dump from the old host, import into CNPG, run verification, re-pair WhatsApp, the Dentist reviews the seeded Reminder rule and spot-checks Patients. Rollback is fixing the import and re-running it. After sign-off, remove the app from Dokku 2 weeks later; the OCI box stays a k3s node.
