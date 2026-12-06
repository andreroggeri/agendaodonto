# Backend

Django API for Agenda Odonto. Local setup is in `docker-compose.yml` at the repo root.

## Legacy import

A one-off load of the old system's database into this one. Code: `core/legacy_import.py`.

**Never commit or post patient data.** That covers the dump, the restored database and the
import report. The report goes to the system temp folder by default and `*legacy-import-report*`
is git-ignored as a safety net.

### What it does

`import_legacy` wipes the target's Reminders, Appointments, Patients, Dental plans and Reminder
rules in one transaction, then loads them again from the old database. Safe to re-run.

| Old (`schedule_*` tables)                  | New                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------- |
| `schedule_patient.name` + `last_name`      | `Patient.name` ("first last", spaces collapsed)                           |
| `schedule_patient.phone`                   | `Patient.phone` in E.164 (Brazil by default); invalid ones kept as they were |
| `schedule_patient.sex`                     | `Patient.sex` (same M/F values)                                           |
| `schedule_patient.dental_plan_id`          | `Patient.dental_plan`                                                     |
| `schedule_patient.dental_plan_card_number` | `Patient.card_number` (empty instead of null)                             |
| `schedule_patient.clinic_id`               | dropped: both clinics become the one practice                             |
| `schedule_dentalplan.name`                 | `DentalPlan.name`, one per lower(trim(name)), trimmed                     |
| `schedule_schedule.date`                   | `Appointment.start` (year below 100: +2000 years, same local time)        |
| `schedule_schedule.duration`               | `Appointment.duration` (kept within 5-480 minutes)                        |
| `schedule_schedule.status` 0 / 1 / 2 / 3   | `pending` / `confirmed` / `no_show` / `cancelled` (anything else: `pending`) |
| `schedule_schedule.dentist_id`, `notification_*` | dropped                                                            |

- **Exact duplicates** (same first name, last name and phone, ignoring case and spacing) become
  one Patient: the record with the most Appointments (then the oldest) is kept and gets all their
  Appointments. The Dental plan comes from the record with the most Appointments that has one;
  the card number only from a record with that plan or no plan. Phone alone never merges:
  families share numbers.
- **Near-duplicates** are only listed: same full name, or same phone and first name, ignoring
  case, spacing and accents.
- **The test Dentist** (`--skip-dentist-email`): the Patients of clinics they own and every
  Appointment of theirs or of those Patients are left out. An unknown email stops the import.
- **One Reminder rule** is seeded: 1 hour before, "Olá {nome}, não se esqueça de sua consulta
  odontológica dia {data} às {hora}." (the old hard-coded text, minus Sr./Sra. and "hoje/amanhã").
  Reminders are planned for future Appointments only.
- **Not imported:** Dentist and Clinic tables, Reminder history, Treatment requests, finance,
  Celery results, the auth token, the old messaging database and Redis. The source is opened
  read-only.
- **The report** lists Dental plan merges, Patient merges, near-duplicates, unparseable phones,
  fixed dates, fixed durations and unknown statuses, with old ids.

`verify_legacy_import` compares the target with the source (minus the test Dentist and the merged
duplicates) and prints PASS/FAIL for: Patients (showing source - test Dentist - merged), merged duplicates
(with `--expect-merges N`), Appointments, Appointments per year, Dental plans,
Reminder rules. It exits non-zero on any FAIL.

### Running it against the private copy

Run everything on your own machine. Ports below are free examples; 5432 is often taken.

1. Restore the old dump into a throwaway Postgres:

   ```sh
   docker run -d --name legacy-source -e POSTGRES_PASSWORD=legacy -p 127.0.0.1:55499:5432 postgres:16
   createdb -h localhost -p 55499 -U postgres legacy   # password: legacy
   # custom-format dump:
   pg_restore --no-owner --no-acl -h localhost -p 55499 -U postgres -d legacy /path/to/old.dump
   # or a plain SQL dump:
   psql -h localhost -p 55499 -U postgres -d legacy -f /path/to/old.sql
   export LEGACY_DATABASE_URL=postgresql://postgres:legacy@localhost:55499/legacy
   ```

2. Find the test Dentist's email:

   ```sh
   psql "$LEGACY_DATABASE_URL" -c "SELECT id, email, first_name FROM schedule_dentist"
   ```

3. Start the new database and run the import from `apps/backend`:

   ```sh
   POSTGRES_HOST_PORT=55498 docker compose up -d postgres   # from the repo root
   cd apps/backend
   export DJANGO_SECRET_KEY=local SERVICE_TOKEN=local \
     MESSAGING_URL=http://localhost:3000 MESSAGING_TOKEN=local \
     POSTGRES_PORT=55498 POSTGRES_PASSWORD=agendaodonto
   uv run python manage.py migrate
   uv run python manage.py import_legacy --skip-dentist-email TEST_DENTIST_EMAIL
   uv run python manage.py verify_legacy_import --skip-dentist-email TEST_DENTIST_EMAIL --expect-merges 13
   ```

4. Read the report (path printed by `import_legacy`). Check the merge count (13 expected), the
   near-duplicates and the 3 fixed dates (any marked "check by hand"). Fix anything by hand in the app after go-live, or
   adjust and re-run.

5. Clean up: `docker rm -f legacy-source` and delete the report.
