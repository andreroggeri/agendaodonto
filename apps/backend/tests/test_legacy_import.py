"""import_legacy and verify_legacy_import against a throwaway source database of SYNTHETIC rows.

The source tables are a minimal copy of the old schema (Django app "schedule"), only the columns
the import reads. Names, phones and card numbers here are made up.
"""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import psycopg
import psycopg.conninfo
import pytest
from django.conf import settings
from django.core.management import CommandError, call_command
from django.utils import timezone

from appointments.models import Appointment
from core.legacy_import import REMINDER_MESSAGE
from dental_plans.models import DentalPlan
from patients.models import Patient
from reminders.models import Reminder, ReminderRule

SP = ZoneInfo("America/Sao_Paulo")
SOURCE_DB = "agendaodonto_legacy_test_source"
TEST_DENTIST = "teste@example.com"

OLD_SCHEMA = """
CREATE TABLE schedule_dentist (id serial PRIMARY KEY, first_name varchar(50), last_name varchar(50),
    email varchar(255) UNIQUE NOT NULL, sex varchar(1));
CREATE TABLE schedule_clinic (id serial PRIMARY KEY, name varchar(50), message varchar(160),
    time_delta double precision, owner_id int NOT NULL REFERENCES schedule_dentist);
CREATE TABLE schedule_dentalplan (id serial PRIMARY KEY, name varchar(100) NOT NULL);
CREATE TABLE schedule_patient (id serial PRIMARY KEY, name varchar(30) NOT NULL, last_name varchar(30) NOT NULL,
    phone varchar(14) NOT NULL, sex varchar(1) NOT NULL, clinic_id int NOT NULL REFERENCES schedule_clinic,
    dental_plan_id int REFERENCES schedule_dentalplan, dental_plan_card_number varchar(50) UNIQUE);
CREATE TABLE schedule_schedule (id serial PRIMARY KEY, patient_id int NOT NULL REFERENCES schedule_patient,
    dentist_id int NOT NULL REFERENCES schedule_dentist, date timestamptz NOT NULL, duration int NOT NULL,
    notification_status int NOT NULL DEFAULT 0, notification_task_id varchar(50), status int NOT NULL);
"""

DENTISTS = [(1, "Dra", "Exemplo", "dra@example.com", "F"), (2, "Teste", "Teste", TEST_DENTIST, "M")]
CLINICS = [(1, "Clínica A", 1), (2, "Clínica B", 1), (3, "Clínica Teste", 2)]
PLANS = [(1, "Amil"), (2, "amil "), (3, "Interodonto")]
# id, first, last, phone, sex, clinic, plan, card
PATIENTS = [
    (1, "Ana", "Souza", "11987654321", "F", 1, 1, "A1"),  # exact duplicate of 2 (case, spaces, phone format)
    (2, "ana ", "SOUZA", "11 98765-4321", "F", 2, None, None),  # more Appointments: kept, takes 1's plan and card
    (3, "Bruno", "Lima", "11912345678", "M", 1, 3, "B1"),  # duplicate of 4, plan and card differ
    (4, "Bruno", "Lima", "11912345678", "M", 1, 2, "B2"),  # more Appointments: its plan and card win
    (5, "Carla", "Dias", "11955554444", "F", 1, None, None),  # near-duplicate: same name, other phone
    (6, "Carla", "Dias", "11966665555", "F", 2, None, None),
    (7, "Davi", "Rocha", "11977778888", "M", 1, None, None),  # family sharing a phone: never merged
    (8, "Elisa", "Rocha", "11977778888", "F", 1, None, None),
    (9, "Fabio", "Melo", "123", "M", 1, None, None),  # unparseable phone
    (10, "Paciente", "Teste", "11911112222", "M", 3, None, None),  # the test Dentist's clinic: skipped
    (11, "José", "Alves", "11944443333", "M", 1, None, None),  # accents differ: near-duplicate, not merged
    (12, "Jose", "Alves", "11944443333", "M", 1, None, None),
    (13, "Gil", "Nunes", "11933332222", "M", 1, 1, None),  # kept: plan, no card
    (14, "Gil", "Nunes", "11933332222", "M", 2, 3, "X9"),  # its card belongs to another plan: dropped
]
PAST_2023 = datetime(2023, 5, 10, 14, 0, tzinfo=SP)
PAST_2024 = datetime(2024, 8, 1, 9, 30, tzinfo=SP)
FUTURE = datetime(2030, 3, 4, 10, 0, tzinfo=SP)
# id, patient, dentist, start (or a year-0024 string), duration, status
APPOINTMENTS = [
    (1, 1, 1, PAST_2023, 30, 1),
    (2, 2, 1, PAST_2024, 30, 1),
    (3, 2, 1, FUTURE, 45, 0),
    (4, 3, 1, PAST_2023, 30, 1),
    (5, 4, 1, PAST_2023, 30, 1),
    (6, 4, 1, PAST_2024, 0, 1),  # duration 0: fixed to the minimum
    (7, 5, 1, FUTURE + timedelta(days=1), 30, 3),
    (8, 7, 1, "0024-03-10 09:00:00 America/Sao_Paulo", 30, 1),  # typo year; local time, as the old app stored it
    (9, 8, 1, PAST_2024, 30, 2),
    (10, 9, 1, FUTURE + timedelta(days=2), 30, 0),
    (11, 10, 2, FUTURE, 30, 0),  # test Dentist
    (12, 10, 2, PAST_2024, 30, 1),  # test Dentist
    (13, 11, 1, PAST_2024, 30, 9),  # unknown status: pending
    (14, 13, 1, PAST_2023, 30, 1),
    (15, 13, 1, PAST_2023, 30, 1),
    (16, 8, 1, "0024-06-01 10:00:00-03", 30, 1),  # typo year stored with a fixed offset: lands off the minute
]


def _conninfo(dbname):
    db = settings.DATABASES["default"]
    return psycopg.conninfo.make_conninfo(
        host=db["HOST"], port=db["PORT"], user=db["USER"], password=db["PASSWORD"], dbname=dbname
    )


@pytest.fixture(scope="session")
def source_url():
    with psycopg.connect(_conninfo("postgres"), autocommit=True) as admin:
        admin.execute(f"DROP DATABASE IF EXISTS {SOURCE_DB}")
        admin.execute(f"CREATE DATABASE {SOURCE_DB}")
    url = _conninfo(SOURCE_DB)
    with psycopg.connect(url) as conn:
        conn.execute(OLD_SCHEMA)
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO schedule_dentist VALUES (%s, %s, %s, %s, %s)", DENTISTS)
            cur.executemany("INSERT INTO schedule_clinic (id, name, owner_id) VALUES (%s, %s, %s)", CLINICS)
            cur.executemany("INSERT INTO schedule_dentalplan VALUES (%s, %s)", PLANS)
            cur.executemany("INSERT INTO schedule_patient VALUES (%s, %s, %s, %s, %s, %s, %s, %s)", PATIENTS)
            cur.executemany(
                "INSERT INTO schedule_schedule (id, patient_id, dentist_id, date, duration, status)"
                " VALUES (%s, %s, %s, %s, %s, %s)",
                APPOINTMENTS,
            )
    yield url
    with psycopg.connect(_conninfo("postgres"), autocommit=True) as admin:
        admin.execute(f"DROP DATABASE IF EXISTS {SOURCE_DB}")


@pytest.fixture
def run_import(db, source_url, tmp_path):
    report = tmp_path / "report.md"

    def run(*extra):
        call_command(
            "import_legacy",
            "--noinput",
            f"--source-url={source_url}",
            f"--skip-dentist-email={TEST_DENTIST}",
            f"--report={report}",
            *extra,
            stdout=None,
        )
        return report.read_text()

    return run


def patient(name, phone=None):
    patients = Patient.objects.filter(name=name)
    return patients.get(phone=phone) if phone else patients.get()


def test_patients_merged_skipped_and_normalized(run_import):
    run_import()
    # 13 Patients outside the test clinic, 3 pairs merged.
    assert Patient.objects.count() == 10
    assert not Patient.objects.filter(name__icontains="teste").exists()

    ana = patient("ana SOUZA")  # the record with more Appointments keeps its name
    assert ana.phone == "+5511987654321"
    assert ana.dental_plan is not None
    assert (ana.dental_plan.name, ana.card_number) == ("Amil", "A1")  # only the other record had them
    assert ana.appointments.count() == 3  # moved from the merged record

    bruno = patient("Bruno Lima")
    assert bruno.dental_plan is not None
    assert (bruno.dental_plan.name, bruno.card_number) == ("Amil", "B2")  # differed: more Appointments wins

    gil = patient("Gil Nunes")
    assert gil.dental_plan is not None
    assert (gil.dental_plan.name, gil.card_number) == ("Amil", "")  # X9 is the other plan's card

    assert Patient.objects.filter(phone="+5511977778888").count() == 2  # shared family phone
    assert Patient.objects.filter(name__in=["Carla Dias"]).count() == 2
    assert Patient.objects.filter(name__in=["José Alves", "Jose Alves"]).count() == 2
    assert patient("Fabio Melo").phone == "123"


def test_appointments_and_plans(run_import):
    run_import()
    assert Appointment.objects.count() == 14  # 16 minus the test Dentist's 2
    davi = patient("Davi Rocha").appointments.get()
    assert davi.start == datetime(2024, 3, 10, 9, 0, tzinfo=SP)
    assert davi.status == "confirmed"
    assert patient("Elisa Rocha").appointments.filter(status="no_show").count() == 1
    assert patient("Carla Dias", "+5511955554444").appointments.get().status == "cancelled"
    assert patient("José Alves").appointments.get().status == "pending"
    assert Appointment.objects.filter(duration=5).count() == 1
    assert list(DentalPlan.objects.values_list("name", flat=True)) == ["Amil", "Interodonto"]


def test_reminder_rule_seeded_and_only_future_appointments_planned(run_import):
    run_import()
    rule = ReminderRule.objects.get()
    assert (rule.lead_minutes, rule.message) == (60, REMINDER_MESSAGE)
    assert all(placeholder in rule.message for placeholder in ("{nome}", "{data}", "{hora}"))

    reminders = Reminder.objects.select_related("appointment")
    assert reminders.count() == Appointment.objects.filter(start__gt=timezone.now()).count() == 3
    assert all(r.appointment.start > timezone.now() for r in reminders)
    assert sorted(r.status for r in reminders) == ["cancelled", "planned", "planned"]


def test_report(run_import):
    report = run_import()
    assert "CONTAINS PATIENT DATA" in report
    assert "## Dental plan merges (same name ignoring case and spaces) (1)" in report
    assert "#1 'Amil', #2 'amil ' -> 'Amil'" in report
    assert "## Patient merges (exact duplicates) (3)" in report
    assert "kept #2 (2 appointments), merged #1 (1 appointments)" in report
    assert "card_number differed (B1, B2), kept B2" in report
    assert "same name: #5 Carla Dias +5511955554444; #6 Carla Dias +5511966665555" in report
    assert "same name: #11 José Alves +5511944443333; #12 Jose Alves +5511944443333" in report
    assert "Rocha" not in report.split("## Near-duplicates")[1].split("## Unparseable")[0]
    assert "#9 Fabio Melo: '123'" in report
    assert "## Fixed dates (+2000 years) (2)" in report
    assert "appointment #8: " in report
    fixed = report.split("## Fixed dates")[1].split("## Fixed durations")[0]
    assert "check by hand" not in next(line for line in fixed.splitlines() if "#8:" in line)
    assert "check by hand" in next(line for line in fixed.splitlines() if "#16:" in line)
    assert "kept #2 (2 appointments), merged #1 (1 appointments); plan from #1; card_number from #1" in report
    assert (
        "Gil Nunes +5511933332222: kept #13 (2 appointments), merged #14 (0 appointments);"
        " plan differed (amil, interodonto), kept amil; card_number dropped (X9, other plan)"
    ) in report
    assert "card_number from #14" not in report
    assert "appointment #6: 0 -> 5 min" in report
    assert "appointment #13: 9 -> pending" in report
    assert "Left out with the test Dentist: 1 Patients, 2 Appointments" in report


def test_rerun_wipes_and_reloads(run_import):
    run_import()
    Patient.objects.create(name="Extra", phone="+5511900000000", sex="F")
    run_import()
    assert Patient.objects.count() == 10
    assert Appointment.objects.count() == 14
    assert ReminderRule.objects.count() == 1
    assert Reminder.objects.count() == 3


def test_wipe_includes_deleted_reminder_rules(run_import):
    ReminderRule.all_objects.create(lead_minutes=120, message="Oi {nome}", deleted_at=timezone.now())
    run_import()
    rule = ReminderRule.all_objects.get()
    assert (rule.lead_minutes, rule.deleted_at) == (60, None)


def test_verify_passes_after_import(run_import, source_url, capsys):
    run_import()
    # skip_checks=False runs Django's system checks first, as manage.py does (#320).
    call_command(
        "verify_legacy_import",
        f"--source-url={source_url}",
        f"--skip-dentist-email={TEST_DENTIST}",
        skip_checks=False,
    )
    out = capsys.readouterr().out
    assert "FAIL" not in out
    for line in (
        "PASS Patients (source 14 - test Dentist 1 - merged 3): expected 10, got 10",
        "PASS Appointments in 2024: expected 6, got 6",
        "PASS Appointments in 2030: expected 3, got 3",
    ):
        assert line in out


def test_verify_checks_expected_merges(run_import, source_url, capsys):
    run_import()
    args = ["verify_legacy_import", f"--source-url={source_url}", f"--skip-dentist-email={TEST_DENTIST}"]
    call_command(*args, "--expect-merges=3")
    assert "PASS Merged duplicates: expected 3, got 3" in capsys.readouterr().out
    with pytest.raises(CommandError):
        call_command(*args, "--expect-merges=13")
    assert "FAIL Merged duplicates: expected 13, got 3" in capsys.readouterr().out


def test_verify_fails_when_counts_differ(run_import, source_url, capsys):
    run_import()
    Appointment.objects.filter(start__year=2023).delete()
    with pytest.raises(CommandError):
        call_command("verify_legacy_import", f"--source-url={source_url}", f"--skip-dentist-email={TEST_DENTIST}")
    assert "FAIL Appointments in 2023: expected 5, got 0" in capsys.readouterr().out


def test_unknown_test_dentist_email_stops_the_import(run_import):
    with pytest.raises(CommandError, match="not found"):
        run_import("--skip-dentist-email=typo@example.com")
    assert not Patient.objects.exists()
