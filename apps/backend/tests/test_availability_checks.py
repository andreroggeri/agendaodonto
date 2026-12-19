"""Free ranges and the slot check: working hours minus time off minus non-cancelled Appointments."""

from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone

from appointments.models import Appointment
from availability.checks import Blocker, Range, check_slot, free_ranges
from availability.models import TimeOff, WorkingHours
from patients.models import Patient
from reminders.messages import PRACTICE_TIMEZONE

pytestmark = pytest.mark.django_db

MONDAY = date(2027, 1, 4)


def at(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=PRACTICE_TIMEZONE)


def plus(day: date, days: int) -> date:
    return day + timedelta(days=days)


def r(day: date, start: int, end: int) -> Range:
    return Range(at(day, start), at(day, end))


@pytest.fixture(autouse=True)
def now(monkeypatch):
    """Sunday evening before MONDAY, unless a test moves it."""

    def set_now(value: datetime) -> None:
        monkeypatch.setattr(timezone, "now", lambda: value)

    set_now(at(plus(MONDAY, -1), 20))
    return set_now


@pytest.fixture(autouse=True)
def weekdays_with_lunch():
    for weekday in range(5):
        WorkingHours.objects.create(weekday=weekday, start_time="08:00", end_time="12:00")
        WorkingHours.objects.create(weekday=weekday, start_time="14:00", end_time="18:00")


def book(start: datetime, duration: int = 30, status: str = Appointment.Status.PENDING) -> Appointment:
    patient = Patient.objects.create(name="Paciente Teste", phone="+5511900000000", sex="F")
    return Appointment.objects.create(patient=patient, start=start, duration=duration, status=status)


class TestFreeRanges:
    def test_working_hours_with_lunch_gap(self):
        assert free_ranges(MONDAY, days=1) == [r(MONDAY, 8, 12), r(MONDAY, 14, 18)]

    def test_closed_weekend_and_sorted(self):
        ranges = free_ranges(MONDAY, days=7)

        assert len(ranges) == 10
        assert ranges == sorted(ranges, key=lambda x: x.start)
        assert ranges[-1] == r(plus(MONDAY, 4), 14, 18)

    def test_defaults_to_14_days(self):
        assert len(free_ranges(MONDAY)) == 20

    def test_appointments_are_cut_out(self):
        book(at(MONDAY, 9), duration=60)
        book(at(MONDAY, 8))  # starts at opening
        book(at(MONDAY, 17, 30))  # ends at closing

        assert free_ranges(MONDAY, days=1) == [
            Range(at(MONDAY, 8, 30), at(MONDAY, 9)),
            r(MONDAY, 10, 12),
            Range(at(MONDAY, 14), at(MONDAY, 17, 30)),
        ]

    def test_cancelled_appointments_do_not_block(self):
        book(at(MONDAY, 9), status=Appointment.Status.CANCELLED)

        assert free_ranges(MONDAY, days=1) == [r(MONDAY, 8, 12), r(MONDAY, 14, 18)]

    def test_appointment_starting_before_the_window_still_blocks(self):
        book(at(MONDAY, 7), duration=120)

        assert free_ranges(MONDAY, days=1)[0] == r(MONDAY, 9, 12)

    def test_multi_day_time_off_without_times_closes_whole_days(self):
        TimeOff.objects.create(start_date=MONDAY, end_date=plus(MONDAY, 2), label="Congresso")

        assert free_ranges(MONDAY, days=4) == [r(plus(MONDAY, 3), 8, 12), r(plus(MONDAY, 3), 14, 18)]

    def test_partial_time_off_is_one_block_from_start_time_to_end_time(self):
        TimeOff.objects.create(start_date=MONDAY, end_date=plus(MONDAY, 1), start_time="10:00", end_time="15:00")

        assert free_ranges(MONDAY, days=2) == [r(MONDAY, 8, 10), r(plus(MONDAY, 1), 15, 18)]

    def test_time_off_with_only_a_start_time_runs_to_the_end_of_the_day(self):
        TimeOff.objects.create(start_date=MONDAY, end_date=MONDAY, start_time="11:00")

        assert free_ranges(MONDAY, days=1) == [r(MONDAY, 8, 11)]

    def test_reversed_same_day_time_off_is_ignored(self):
        # The API rejects end_time <= start_time on one day, but the admin saves through the model.
        TimeOff.objects.create(start_date=MONDAY, end_date=MONDAY, start_time="10:00", end_time="09:00")

        assert free_ranges(MONDAY, days=1) == [r(MONDAY, 8, 12), r(MONDAY, 14, 18)]
        assert check_slot(at(MONDAY, 8, 30), 120).ok

    def test_past_times_are_never_free(self, now):
        now(at(MONDAY, 9, 30))

        assert free_ranges(MONDAY, days=1) == [Range(at(MONDAY, 9, 30), at(MONDAY, 12)), r(MONDAY, 14, 18)]

    def test_now_cut_is_rounded_up_to_5_minutes(self, now):
        now(at(MONDAY, 9, 31).replace(second=7, microsecond=123))

        assert free_ranges(MONDAY, days=1)[0].start == at(MONDAY, 9, 35)

    def test_ranges_are_in_sao_paulo_time_with_a_utc_now_and_db_appointment(self, now):
        now(at(MONDAY, 9, 2).astimezone(ZoneInfo("UTC")))
        book(at(MONDAY, 10), duration=60)

        ranges = free_ranges(MONDAY, days=1)

        assert [(x.start.strftime("%H:%M"), x.end.strftime("%H:%M")) for x in ranges] == [
            ("09:05", "10:00"),
            ("11:00", "12:00"),
            ("14:00", "18:00"),
        ]
        assert {x.start.tzinfo for x in ranges} | {x.end.tzinfo for x in ranges} == {PRACTICE_TIMEZONE}

    def test_days_fully_in_the_past_are_empty(self, now):
        now(at(plus(MONDAY, 2), 12))

        assert free_ranges(MONDAY, days=2) == []

    def test_sao_paulo_has_no_dst(self):
        # Before 2019, DST would have started on the first Sunday of November.
        november = date(2027, 11, 1)

        ranges = free_ranges(november, days=14)

        assert {x.start.utcoffset() for x in ranges} == {timedelta(hours=-3)}
        assert ranges[0].start == datetime(2027, 11, 1, 11, tzinfo=ZoneInfo("UTC"))


class TestCheckSlot:
    def test_free_slot_is_ok(self):
        result = check_slot(at(MONDAY, 9), 30)

        assert result.ok
        assert result.blocked_by is None

    def test_slot_filling_a_whole_range_is_ok(self):
        assert check_slot(at(MONDAY, 8), 4 * 60).ok

    @pytest.mark.parametrize(
        ("start", "duration"),
        [
            (at(MONDAY, 7, 30), 60),  # starts before opening
            (at(MONDAY, 17, 30), 60),  # ends after closing
            (at(MONDAY, 11, 30), 60),  # spans the lunch gap
            (at(MONDAY, 12), 30),  # inside the lunch gap
            (at(plus(MONDAY, 5), 9), 30),  # Saturday
        ],
    )
    def test_outside_working_hours_is_closed(self, start, duration):
        assert check_slot(start, duration).blocked_by == Blocker.CLOSED

    def test_touching_ranges_are_merged(self):
        WorkingHours.objects.create(weekday=0, start_time="12:00", end_time="14:00")

        assert check_slot(at(MONDAY, 11), 4 * 60).ok

    def test_time_off_blocks_and_is_returned(self):
        time_off = TimeOff.objects.create(start_date=MONDAY, end_date=MONDAY, start_time="10:00", end_time="11:00")

        result = check_slot(at(MONDAY, 10, 30), 60)

        assert result.blocked_by == Blocker.TIME_OFF
        assert result.time_off == time_off

    def test_touching_time_off_is_ok(self):
        TimeOff.objects.create(start_date=MONDAY, end_date=MONDAY, start_time="10:00", end_time="11:00")

        assert check_slot(at(MONDAY, 9), 60).ok
        assert check_slot(at(MONDAY, 11), 60).ok

    def test_clashing_appointment_is_returned(self):
        appointment = book(at(MONDAY, 9), duration=60)

        result = check_slot(at(MONDAY, 9, 30), 60)

        assert result.blocked_by == Blocker.APPOINTMENT
        assert result.appointment == appointment

    def test_touching_appointments_are_ok(self):
        book(at(MONDAY, 9), duration=60)

        assert check_slot(at(MONDAY, 8), 60).ok
        assert check_slot(at(MONDAY, 10), 60).ok

    def test_cancelled_appointment_does_not_block(self):
        book(at(MONDAY, 9), status=Appointment.Status.CANCELLED)

        assert check_slot(at(MONDAY, 9), 30).ok

    def test_moving_an_appointment_ignores_itself(self):
        appointment = book(at(MONDAY, 9), duration=60)
        other = book(at(MONDAY, 10, 30))

        assert check_slot(at(MONDAY, 9, 30), 60, ignore_appointment=appointment).ok
        result = check_slot(at(MONDAY, 10), 60, ignore_appointment=appointment)
        assert result.appointment == other

    def test_past_start_is_blocked(self, now):
        now(at(MONDAY, 9, 30))

        assert check_slot(at(MONDAY, 9), 30).blocked_by == Blocker.PAST
        assert check_slot(at(MONDAY, 9, 30), 30).ok
