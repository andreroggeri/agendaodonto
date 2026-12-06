"""Wipe and reload Patients, Appointments and Dental plans from the old database. See README.md."""

import os
import tempfile
from pathlib import Path
from typing import TypedDict, Unpack

from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import connection
from django.utils import timezone

from core import legacy_import


class SourceOptions(TypedDict):
    source_url: str
    skip_dentist_email: list[str]


class ImportOptions(SourceOptions):
    report: str | None
    interactive: bool


def default_report_path() -> str:
    # Outside the repo on purpose: the report holds patient data.
    stamp = f"{timezone.localtime():%Y%m%d-%H%M%S}"
    return str(Path(tempfile.gettempdir()) / f"agendaodonto-legacy-import-report-{stamp}.md")


def add_source_arguments(parser: CommandParser) -> None:
    parser.add_argument(
        "--source-url",
        default=os.environ.get(legacy_import.SOURCE_URL_ENV, ""),
        help=f"Postgres URL of the restored old database. Default: ${legacy_import.SOURCE_URL_ENV}.",
    )
    parser.add_argument(
        "--skip-dentist-email",
        action="append",
        default=[],
        metavar="EMAIL",
        help="The test Dentist: their clinic's Patients and their Appointments are left out. Repeatable.",
    )


def read_source(options: SourceOptions) -> legacy_import.Source:
    if not options["source_url"]:
        raise CommandError(f"Give --source-url or set {legacy_import.SOURCE_URL_ENV}.")
    try:
        with legacy_import.connect(options["source_url"]) as conn:
            return legacy_import.read_source(conn, options["skip_dentist_email"])
    except ValueError as error:
        raise CommandError(str(error)) from error


class Command(BaseCommand):
    help = "Wipe and reload Patients, Appointments, Dental plans and Reminder rules from the old database."

    def add_arguments(self, parser: CommandParser) -> None:
        add_source_arguments(parser)
        parser.add_argument(
            "--report",
            default=None,
            help="Report file. Default: agendaodonto-legacy-import-report-<time>.md in the system temp folder.",
        )
        parser.add_argument(
            "--noinput", "--no-input", action="store_false", dest="interactive", help="Do not ask to confirm the wipe."
        )

    def handle(self, *args: str, **options: Unpack[ImportOptions]) -> None:
        if not options["skip_dentist_email"]:
            self.stderr.write(self.style.WARNING("No --skip-dentist-email: the test Dentist's data will be imported."))
        if options["interactive"]:
            target = connection.settings_dict["NAME"]
            answer = input(
                f"This deletes every Patient, Appointment, Reminder, Dental plan and Reminder rule"
                f" in '{target}'. Type 'yes': "
            )
            if answer != "yes":
                raise CommandError("Cancelled.")

        source = read_source(options)
        result = legacy_import.build(source)
        report = legacy_import.load(result)

        path = Path(options["report"] or default_report_path())
        path.write_text(legacy_import.render_report(report), encoding="utf-8")
        self.stdout.write(
            f"Imported {report.imported_patients} Patients, {report.imported_appointments} Appointments,"
            f" {report.imported_plans} Dental plans; planned {report.planned_reminders} Reminders."
        )
        self.stdout.write(f"Report (patient data, never commit or post it): {path}")
