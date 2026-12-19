"""When the clinic is free: working hours minus time off minus non-cancelled Appointments.

Used by the AI scheduling actions (see #207): `free_ranges` lists the free time to offer, and
`check_slot` says whether one proposed time can be booked. All times are in America/Sao_Paulo.
Returned ranges are in São Paulo time. Ranges are half-open, so an Appointment ending at 10:00 does not clash with one starting at 10:00.
Past times are never free.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from enum import StrEnum

from django.utils import timezone

from appointments.models import MAX_DURATION, Appointment
from reminders.messages import PRACTICE_TIMEZONE

from .models import TimeOff, WorkingHours

ROUND_MINUTES = 5  # the free time left today starts on a whole 5 minutes


@dataclass(frozen=True)
class Range:
    start: datetime
    end: datetime

    def overlaps(self, other: "Range") -> bool:
        return self.start < other.end and other.start < self.end


class Blocker(StrEnum):
    PAST = "past"
    CLOSED = "closed"
    TIME_OFF = "time_off"
    APPOINTMENT = "appointment"


@dataclass(frozen=True)
class SlotCheck:
    """`blocked_by` is None when the slot is free. For a clash, `time_off` or `appointment` says which one."""

    blocked_by: Blocker | None = None
    time_off: TimeOff | None = None
    appointment: Appointment | None = None

    @property
    def ok(self) -> bool:
        return self.blocked_by is None


def free_ranges(start_date: date, days: int = 14) -> list[Range]:
    """Free time from the start of `start_date` for `days` days, sorted."""
    window = Range(_at(start_date, time()), _at(start_date + timedelta(days=days), time()))
    busy = [Range(window.start, max(window.start, _now_rounded_up()))]
    busy += [_time_off_range(t) for t in _time_off_in(window)]
    busy += [_appointment_range(a) for a in _appointments_in(window)]
    free = _subtract(_open_ranges(window), busy)
    return [Range(r.start.astimezone(PRACTICE_TIMEZONE), r.end.astimezone(PRACTICE_TIMEZONE)) for r in free]


def check_slot(start: datetime, duration: int, ignore_appointment: Appointment | None = None) -> SlotCheck:
    """Whether `duration` minutes from `start` can be booked; `ignore_appointment` is the one being moved."""
    slot = Range(start, start + timedelta(minutes=duration))
    if slot.start < timezone.now():
        return SlotCheck(Blocker.PAST)
    if not any(r.start <= slot.start and slot.end <= r.end for r in _open_ranges(slot)):
        return SlotCheck(Blocker.CLOSED)
    if time_off := _time_off_in(slot):
        return SlotCheck(Blocker.TIME_OFF, time_off=time_off[0])
    ignored = ignore_appointment.pk if ignore_appointment else None
    if clashes := [a for a in _appointments_in(slot) if a.pk != ignored]:
        return SlotCheck(Blocker.APPOINTMENT, appointment=clashes[0])
    return SlotCheck()


def _now_rounded_up() -> datetime:
    """Now, rounded up to a whole ROUND_MINUTES, so the first free range today starts at a time worth offering."""
    now = timezone.now().astimezone(PRACTICE_TIMEZONE)
    floor = now.replace(minute=now.minute - now.minute % ROUND_MINUTES, second=0, microsecond=0)
    return floor if floor == now else floor + timedelta(minutes=ROUND_MINUTES)


def _at(day: date, at: time) -> datetime:
    return datetime.combine(day, at, tzinfo=PRACTICE_TIMEZONE)


def _days(window: Range) -> list[date]:
    first, last = window.start.astimezone(PRACTICE_TIMEZONE).date(), window.end.astimezone(PRACTICE_TIMEZONE).date()
    return [first + timedelta(days=n) for n in range((last - first).days + 1)]


def _open_ranges(window: Range) -> list[Range]:
    """Working hours on the days `window` touches, with touching ranges merged."""
    hours = list(WorkingHours.objects.all())
    ranges = [
        Range(_at(day, h.start_time), _at(day, h.end_time))
        for day in _days(window)
        for h in hours
        if h.weekday == day.weekday()
    ]
    merged: list[Range] = []
    for r in sorted(ranges, key=lambda r: r.start):
        if merged and r.start <= merged[-1].end:
            merged[-1] = Range(merged[-1].start, max(merged[-1].end, r.end))
        else:
            merged.append(r)
    return [r for r in merged if r.overlaps(window)]


def _time_off_range(time_off: TimeOff) -> Range:
    """One continuous block: the start time applies to the start date, the end time to the end date."""
    start = _at(time_off.start_date, time_off.start_time or time())
    if time_off.end_time is None:
        return Range(start, _at(time_off.end_date + timedelta(days=1), time()))
    return Range(start, _at(time_off.end_date, time_off.end_time))


def _time_off_in(window: Range) -> list[TimeOff]:
    """Time off overlapping `window`. A block ending at or before its start (only the API checks times) is ignored."""
    days = _days(window)
    candidates = TimeOff.objects.filter(start_date__lte=days[-1], end_date__gte=days[0])
    blocks = [(t, _time_off_range(t)) for t in candidates]
    return [t for t, block in blocks if block.start < block.end and block.overlaps(window)]


def _appointment_range(appointment: Appointment) -> Range:
    return Range(appointment.start, appointment.start + timedelta(minutes=appointment.duration))


def _appointments_in(window: Range) -> list[Appointment]:
    candidates = (
        Appointment.objects.exclude(status=Appointment.Status.CANCELLED)
        .filter(start__lt=window.end, start__gt=window.start - timedelta(minutes=MAX_DURATION))
        .select_related("patient")
    )
    return [a for a in candidates if _appointment_range(a).overlaps(window)]


def _subtract(ranges: Iterable[Range], busy: Iterable[Range]) -> list[Range]:
    result = list(ranges)
    for b in busy:
        pieces: list[Range] = []
        for r in result:
            if not r.overlaps(b):
                pieces.append(r)
                continue
            if r.start < b.start:
                pieces.append(Range(r.start, b.start))
            if b.end < r.end:
                pieces.append(Range(b.end, r.end))
        result = pieces
    return sorted(result, key=lambda r: r.start)
