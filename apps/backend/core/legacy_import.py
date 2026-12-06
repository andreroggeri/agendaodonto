"""One-off import of the old system's database into the new schema. See README.md, "Legacy import".

The source is a restored copy of the old dump, read with plain SQL over its own tables (old Django
app "schedule"). `read_source` reads it, `build` turns it into what to write plus the report, and
`load` wipes and reloads the target in one transaction.
"""

import unicodedata
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from zoneinfo import ZoneInfo

import psycopg
from django.db import transaction
from django.utils import timezone
from psycopg.rows import dict_row
from rest_framework.exceptions import ValidationError

from appointments.models import MAX_DURATION, MIN_DURATION, Appointment
from dental_plans.models import DentalPlan
from patients.models import Patient
from patients.serializers import to_e164
from reminders.models import Reminder, ReminderRule
from reminders.services import plan_for_rule

SOURCE_URL_ENV = "LEGACY_DATABASE_URL"
PRACTICE_TIMEZONE = ZoneInfo("America/Sao_Paulo")

# Old schedule.status (an integer) to the new Appointment status.
STATUS_MAP = {
    0: Appointment.Status.PENDING,  # Pendente
    1: Appointment.Status.CONFIRMED,  # Confirmado
    2: Appointment.Status.NO_SHOW,  # Faltou
    3: Appointment.Status.CANCELLED,  # Cancelou
}

# The old reminder went out 1 hour before (Clinic.time_delta = 1.0) with the text hard-coded in
# Schedule.get_message: "Olá {Sr./Sra.} {first name}, não se esqueça de sua consulta odontológica
# {hoje | amanhã | dia dd/mm} às {HH:MM}." Same words with the new placeholders.
REMINDER_LEAD_MINUTES = 60
REMINDER_MESSAGE = "Olá {nome}, não se esqueça de sua consulta odontológica dia {data} às {hora}."

# Typo fix: the old dump has dates in year 0024 (meant 2024).
YEAR_TYPO_BELOW = 100
YEAR_TYPO_FIX = 2000


# --- Reading the source --------------------------------------------------------------------------


@dataclass
class Source:
    plans: list[dict]  # id, name
    patients: list[dict]  # id, first_name, last_name, phone, sex, dental_plan_id, card_number
    appointments: list[dict]  # id, patient_id, start, duration, status
    skipped_patients: int
    skipped_appointments: int


def connect(url):
    # psycopg's documented usage; ty can't infer the row type from row_factory=dict_row.
    conn = psycopg.connect(url, row_factory=dict_row)  # ty: ignore[invalid-argument-type]
    conn.read_only = True  # the import never writes to the old database
    return conn


def skipped_dentist_ids(conn, emails):
    """Ids of the Dentists to leave out. Every email must exist, so a typo cannot import test data."""
    emails = [email.strip().lower() for email in emails]
    rows = conn.execute("SELECT id, lower(email) AS email FROM schedule_dentist WHERE lower(email) = ANY(%s)", [emails])
    found = {row["email"]: row["id"] for row in rows}
    missing = sorted(set(emails) - set(found))
    if missing:
        raise ValueError(f"Dentist email not found in the source: {', '.join(missing)}")
    return list(found.values())


# Patients of a clinic owned by a skipped Dentist, and Appointments of a skipped Dentist or of a
# skipped Patient, are left out.
SKIPPED_PATIENT = "c.owner_id = ANY(%(skip)s)"
SKIPPED_APPOINTMENT = f"(s.dentist_id = ANY(%(skip)s) OR {SKIPPED_PATIENT})"
PATIENTS_FROM = "FROM schedule_patient p JOIN schedule_clinic c ON c.id = p.clinic_id"
APPOINTMENTS_FROM = (
    "FROM schedule_schedule s JOIN schedule_patient p ON p.id = s.patient_id"
    " JOIN schedule_clinic c ON c.id = p.clinic_id"
)


def read_source(conn, skip_emails):
    params = {"skip": skipped_dentist_ids(conn, skip_emails)}
    plans = conn.execute("SELECT id, name FROM schedule_dentalplan ORDER BY id").fetchall()
    patients = conn.execute(
        "SELECT p.id, p.name AS first_name, p.last_name, p.phone, p.sex, p.dental_plan_id,"
        f" p.dental_plan_card_number AS card_number {PATIENTS_FROM} WHERE NOT {SKIPPED_PATIENT} ORDER BY p.id",
        params,
    ).fetchall()
    appointments = conn.execute(
        "SELECT s.id, s.patient_id, s.date AS start, s.duration, s.status"
        f" {APPOINTMENTS_FROM} WHERE NOT {SKIPPED_APPOINTMENT} ORDER BY s.id",
        params,
    ).fetchall()
    skipped_patients = conn.execute(f"SELECT count(*) AS n {PATIENTS_FROM} WHERE {SKIPPED_PATIENT}", params).fetchone()
    skipped_appointments = conn.execute(
        f"SELECT count(*) AS n {APPOINTMENTS_FROM} WHERE {SKIPPED_APPOINTMENT}", params
    ).fetchone()
    return Source(plans, patients, appointments, skipped_patients["n"], skipped_appointments["n"])


# --- Normalizing ---------------------------------------------------------------------------------


def normalize_phone(raw):
    """(phone to store, ok). E.164 when it is a valid number (Brazil by default), else raw."""
    raw = (raw or "").strip()
    try:
        return to_e164(raw), True
    except ValidationError:
        return raw, False


def normalize_name(name):
    """Case and spacing ignored. Used for exact duplicates."""
    return " ".join((name or "").casefold().split())


def loose_name(name):
    """Also ignores accents. Used for near-duplicates only."""
    decomposed = unicodedata.normalize("NFKD", normalize_name(name))
    return "".join(char for char in decomposed if not unicodedata.combining(char))


def full_name(first, last):
    return " ".join(f"{first or ''} {last or ''}".split())


def duplicate_key(patient, phone):
    """Exact duplicates share this: normalized first name, last name and phone."""
    return normalize_name(patient["first_name"]), normalize_name(patient["last_name"]), phone


def fix_year(start):
    """(start, fixed). Year-0024 style typos get +2000 years, same local wall-clock time."""
    if start.year >= YEAR_TYPO_BELOW:
        return start, False
    local = start.astimezone(PRACTICE_TIMEZONE)
    return local.replace(year=local.year + YEAR_TYPO_FIX, tzinfo=PRACTICE_TIMEZONE), True


# --- Building ------------------------------------------------------------------------------------


@dataclass
class Report:
    source_patients: int = 0
    skipped_patients: int = 0
    skipped_appointments: int = 0
    plan_merges: list[str] = field(default_factory=list)
    merges: list[str] = field(default_factory=list)
    near_duplicates: list[str] = field(default_factory=list)
    bad_phones: list[str] = field(default_factory=list)
    fixed_dates: list[str] = field(default_factory=list)
    fixed_durations: list[str] = field(default_factory=list)
    unknown_statuses: list[str] = field(default_factory=list)
    imported_plans: int = 0
    imported_patients: int = 0
    imported_appointments: int = 0
    planned_reminders: int = 0


@dataclass
class Result:
    plans: dict  # plan key -> name
    patients: list[dict]  # kept patient: old id, name, phone, sex, plan key, card number
    appointments: list[dict]  # old patient id of the kept patient, start, duration, status
    report: Report


def plan_key(name):
    return (name or "").strip().lower()


def build(source):  # noqa: C901 - one-off import, read top to bottom
    report = Report(
        source_patients=len(source.patients) + source.skipped_patients,
        skipped_patients=source.skipped_patients,
        skipped_appointments=source.skipped_appointments,
    )

    # Dental plans: one per lower(trim(name)); the lowest old id names it.
    plans, plan_of, groups = {}, {}, defaultdict(list)
    for plan in source.plans:
        key = plan_key(plan["name"])
        plans.setdefault(key, (plan["name"] or "").strip())
        plan_of[plan["id"]] = key
        groups[key].append(plan)
    for key, group in groups.items():
        if len(group) > 1:
            names = ", ".join(f"#{plan['id']} {plan['name']!r}" for plan in group)
            report.plan_merges.append(f"{names} -> {plans[key]!r}")

    count = defaultdict(int)
    for appointment in source.appointments:
        count[appointment["patient_id"]] += 1

    # Patients: group exact duplicates; the one with the most Appointments (then lowest id) is kept.
    by_key = defaultdict(list)
    for patient in source.patients:
        phone, ok = normalize_phone(patient["phone"])
        patient = {**patient, "phone_e164": phone, "plan": plan_of.get(patient["dental_plan_id"])}
        patient["card_number"] = (patient["card_number"] or "").strip()
        if not ok:
            name = full_name(patient["first_name"], patient["last_name"])
            report.bad_phones.append(f"#{patient['id']} {name}: {patient['phone']!r}")
        by_key[duplicate_key(patient, phone)].append(patient)

    kept_of, kept = {}, []
    for group in by_key.values():
        group.sort(key=lambda p: (-count[p["id"]], p["id"]))
        keeper = group[0]
        row = {
            "id": keeper["id"],
            "name": full_name(keeper["first_name"], keeper["last_name"]),
            "first_name": keeper["first_name"],
            "phone": keeper["phone_e164"],
            "sex": keeper["sex"],
        }
        # Plan from the record with the most Appointments that has one. The card number travels with
        # it: only from a record with that plan or with no plan, so it never lands on another plan.
        plan_from = next((p for p in group if p["plan"]), None)
        row["plan"] = plan_from["plan"] if plan_from else None
        card_from = next((p for p in group if p["card_number"] and p["plan"] in (row["plan"], None)), None)
        row["card_number"] = card_from["card_number"] if card_from else ""
        row["plan_from"] = plan_from["id"] if plan_from else None
        row["card_from"] = card_from["id"] if card_from else None
        kept.append(row)
        for patient in group:
            kept_of[patient["id"]] = keeper["id"]
        if len(group) > 1:
            report.merges.append(_merge_line(row, group, count))

    report.near_duplicates = _near_duplicates(kept)

    appointments = []
    for old in source.appointments:
        start, fixed = fix_year(old["start"])
        if fixed:
            line = f"appointment #{old['id']}: {old['start'].isoformat()} -> {start.isoformat()}"
            # Off a whole 5 minutes: the old app may have stored it with another offset.
            if start.minute % 5 or start.second or start.microsecond:
                line += " (check by hand)"
            report.fixed_dates.append(line)
        duration = min(max(old["duration"] or 0, MIN_DURATION), MAX_DURATION)
        if duration != old["duration"]:
            report.fixed_durations.append(f"appointment #{old['id']}: {old['duration']} -> {duration} min")
        status = STATUS_MAP.get(old["status"])
        if status is None:
            status = Appointment.Status.PENDING
            report.unknown_statuses.append(f"appointment #{old['id']}: {old['status']!r} -> pending")
        appointments.append(
            {"patient": kept_of[old["patient_id"]], "start": start, "duration": duration, "status": status}
        )

    return Result(plans, sorted(kept, key=lambda p: p["id"]), appointments, report)


def _merge_line(row, group, count):
    others = ", ".join(f"#{p['id']} ({count[p['id']]} appointments)" for p in group[1:])
    line = f"{row['name']} {row['phone']}: kept #{row['id']} ({count[row['id']]} appointments), merged {others}"
    for name in ("plan", "card_number"):
        values = sorted({p[name] for p in group if p[name]})
        if len(values) > 1:
            line += f"; {name} differed ({', '.join(values)}), kept {row[name] or 'none'}"
    for name, source_id in (("plan", row["plan_from"]), ("card_number", row["card_from"])):
        if source_id is not None and source_id != row["id"]:
            line += f"; {name} from #{source_id}"
    dropped = sorted({p["card_number"] for p in group if p["card_number"] and p["plan"] not in (row["plan"], None)})
    if dropped:
        line += f"; card_number dropped ({', '.join(dropped)}, other plan)"
    return line


def _near_duplicates(kept):
    """Kept Patients that may be the same person. Two rules, both ignoring case, spacing and accents:

    - same full name;
    - same phone and same first name.

    Not merged, since they differ in phone, last name or accents. A family sharing a phone has
    different first names, so it is not listed.
    """
    by_name, by_phone = defaultdict(list), defaultdict(list)
    for row in kept:
        by_name[loose_name(row["name"])].append(row)
        if row["phone"]:
            by_phone[(row["phone"], loose_name(row["first_name"]))].append(row)
    lines = []
    for rule, groups in (("same name", by_name), ("same phone and first name", by_phone)):
        lines.extend(
            f"{rule}: " + "; ".join(f"#{r['id']} {r['name']} {r['phone']}" for r in group)
            for group in groups.values()
            if len(group) > 1
        )
    return lines


# --- Loading -------------------------------------------------------------------------------------


def load(result, now=None):
    """Wipe Reminders, Appointments, Patients, Dental plans and Reminder rules, then load `result`."""
    report = result.report
    with transaction.atomic():
        Reminder.objects.all().delete()
        Appointment.objects.all().delete()
        Patient.objects.all().delete()
        DentalPlan.objects.all().delete()
        ReminderRule.all_objects.all().delete()

        plans = {key: DentalPlan(name=name) for key, name in result.plans.items()}
        DentalPlan.objects.bulk_create(plans.values())
        patients = {
            row["id"]: Patient(
                name=row["name"],
                phone=row["phone"],
                sex=row["sex"],
                dental_plan=plans.get(row["plan"]),
                card_number=row["card_number"],
            )
            for row in result.patients
        }
        Patient.objects.bulk_create(patients.values())
        Appointment.objects.bulk_create(
            [
                Appointment(
                    patient=patients[row["patient"]], start=row["start"], duration=row["duration"], status=row["status"]
                )
                for row in result.appointments
            ],
            batch_size=1000,
        )

        # Plans future Appointments only; past ones get no Reminder at all.
        rule = ReminderRule.objects.create(lead_minutes=REMINDER_LEAD_MINUTES, message=REMINDER_MESSAGE)
        plan_for_rule(rule, now or timezone.now())

        report.imported_plans = len(plans)
        report.imported_patients = len(patients)
        report.imported_appointments = len(result.appointments)
        report.planned_reminders = Reminder.objects.count()
    return report


def render_report(report, generated_at=None):
    generated_at = generated_at or datetime.now(PRACTICE_TIMEZONE)
    merged_away = report.source_patients - report.skipped_patients - report.imported_patients
    lines = [
        "# Legacy import report",
        "",
        "CONTAINS PATIENT DATA. Never commit or post this file.",
        "",
        f"Generated {generated_at:%Y-%m-%d %H:%M}. Old ids are the source database ids.",
        "",
        "## Counts",
        "",
        f"- Patients in source: {report.source_patients}",
        f"- Left out with the test Dentist: {report.skipped_patients} Patients, {report.skipped_appointments} Appointments",
        f"- Merged away as exact duplicates: {merged_away}",
        f"- Imported: {report.imported_patients} Patients, {report.imported_appointments} Appointments",
        f"- Imported Dental plans: {report.imported_plans}",
        f"- Reminders planned for future Appointments: {report.planned_reminders}",
    ]
    sections = [
        ("Dental plan merges (same name ignoring case and spaces)", report.plan_merges),
        ("Patient merges (exact duplicates)", report.merges),
        ("Near-duplicates (not merged; check by hand)", report.near_duplicates),
        ("Unparseable phones (imported as they were)", report.bad_phones),
        ("Fixed dates (+2000 years)", report.fixed_dates),
        (f"Fixed durations (kept within {MIN_DURATION}-{MAX_DURATION} min)", report.fixed_durations),
        ("Unknown statuses (imported as pending)", report.unknown_statuses),
    ]
    for title, items in sections:
        lines += ["", f"## {title} ({len(items)})", ""]
        lines += [f"- {item}" for item in items] or ["None."]
    return "\n".join(lines) + "\n"
