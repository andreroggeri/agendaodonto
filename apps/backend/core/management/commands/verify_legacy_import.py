"""Compare the imported data with the old database. Prints PASS/FAIL per line. See README.md."""

from collections import Counter
from collections.abc import Iterator
from typing import Unpack

from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db.models import Count
from django.db.models.functions import ExtractYear

from appointments.models import Appointment
from core import legacy_import
from core.management.commands.import_legacy import SourceOptions, add_source_arguments, read_source
from dental_plans.models import DentalPlan
from patients.models import Patient
from reminders.models import ReminderRule


class VerifyOptions(SourceOptions):
    expect_merges: int | None


class Command(BaseCommand):
    help = "Check Patient, Appointment and Dental plan counts against the old database."

    def add_arguments(self, parser: CommandParser) -> None:
        add_source_arguments(parser)
        parser.add_argument(
            "--expect-merges",
            type=int,
            default=None,
            metavar="N",
            help="Patients expected to be merged away as exact duplicates. FAIL when it differs.",
        )

    def handle(self, *args: str, **options: Unpack[VerifyOptions]) -> None:
        source = read_source(options)
        self.stdout.write(
            f"Source: {len(source.patients)} Patients and {len(source.appointments)} Appointments after leaving out"
            f" the test Dentist ({source.skipped_patients} Patients, {source.skipped_appointments} Appointments)."
        )
        failures = sum(
            not self.report(label, expected, actual)
            for label, expected, actual in self.checks(source, options["expect_merges"])
        )
        if failures:
            raise CommandError(f"{failures} check(s) failed.")
        self.stdout.write(self.style.SUCCESS("All checks passed."))

    def checks(self, source: legacy_import.Source, expect_merges: int | None) -> Iterator[tuple[str, int, int]]:
        # Expected Patients: source minus the test Dentist's (left out by the query) minus exact
        # duplicates merged away. The merge count uses the import's own rule, so --expect-merges
        # checks it against a number counted by hand.
        keys = {legacy_import.duplicate_key(p, legacy_import.normalize_phone(p["phone"])[0]) for p in source.patients}
        merged = len(source.patients) - len(keys)
        total = len(source.patients) + source.skipped_patients
        if expect_merges is not None:
            yield "Merged duplicates", expect_merges, merged
        label = f"Patients (source {total} - test Dentist {source.skipped_patients} - merged {merged})"
        yield label, len(keys), Patient.objects.count()

        tz = legacy_import.PRACTICE_TIMEZONE
        expected_years = Counter(legacy_import.fix_year(a["start"])[0].astimezone(tz).year for a in source.appointments)
        actual_years = dict(
            Appointment.objects.annotate(year=ExtractYear("start", tzinfo=tz))
            .values_list("year")
            .annotate(n=Count("id"))
        )
        yield "Appointments", len(source.appointments), Appointment.objects.count()
        for year in sorted(set(expected_years) | set(actual_years)):
            yield f"Appointments in {year}", expected_years.get(year, 0), actual_years.get(year, 0)

        yield "Dental plans", len({legacy_import.plan_key(p["name"]) for p in source.plans}), DentalPlan.objects.count()
        yield "Reminder rules", 1, ReminderRule.objects.count()

    def report(self, label: str, expected: int, actual: int) -> bool:
        ok = expected == actual
        status = self.style.SUCCESS("PASS") if ok else self.style.ERROR("FAIL")
        self.stdout.write(f"{status} {label}: expected {expected}, got {actual}")
        return ok
