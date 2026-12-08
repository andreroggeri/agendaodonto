"""Reminder planning, as a pure function. No database access here.

Given one Appointment, the Reminder rules, that Appointment's Reminders and `now`, `plan_reminders`
returns what should change. The caller writes the changes (see `reminders.services`) or, for a
preview, only counts them. Rules are in docs/specs/phase-1.md, "Reminder behaviour".
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Protocol

from django.db.models import TextChoices


class ReminderStatus(TextChoices):
    PLANNED = "planned", "Planejado"
    SENT = "sent", "Enviado"
    NO_WHATSAPP = "no_whatsapp", "Sem WhatsApp"
    FAILED = "failed", "Falhou"
    SKIPPED = "skipped", "Ignorado"
    CANCELLED = "cancelled", "Cancelado"


# Unsent Reminders follow their Appointment and rule. The other statuses are final results of a
# send attempt and never change again; "failed" is final too, since Celery already retried it.
UNSENT = frozenset({ReminderStatus.PLANNED, ReminderStatus.SKIPPED, ReminderStatus.CANCELLED})


class AppointmentLike(Protocol):
    start: datetime
    status: str


class RuleLike(Protocol):
    id: int
    lead_minutes: int


class ReminderLike(Protocol):
    pk: int
    rule_id: int
    due_at: datetime
    status: str


@dataclass(frozen=True)
class ReminderChange:
    """The Reminder for `rule_id` should now have this due time and status.

    `before` is the Reminder as it was, or None when it does not exist yet.
    """

    rule_id: int
    due_at: datetime
    status: str
    before: ReminderLike | None


def plan_reminders(
    appointment: AppointmentLike,
    rules: Sequence[RuleLike],
    reminders: Sequence[ReminderLike],
    now: datetime,
) -> list[ReminderChange]:
    """The changes that bring the Appointment's Reminders for `rules` in line with it.

    Reminders of rules not in `rules` are ignored. Returns only real changes, in `rules` order.
    """
    # No-show: the Appointment is over; leave its Reminders as they are.
    if appointment.status == "no_show":
        return []

    by_rule = {reminder.rule_id: reminder for reminder in reminders}
    changes = []
    for rule in rules:
        before = by_rule.get(rule.id)
        if before is not None and before.status not in UNSENT:
            continue
        due_at = appointment.start - timedelta(minutes=rule.lead_minutes)
        status = _status(appointment, before, due_at, now)
        if before is None or (before.due_at, before.status) != (due_at, status):
            changes.append(ReminderChange(rule.id, due_at, status, before))
    return changes


def _status(
    appointment: AppointmentLike, before: ReminderLike | None, due_at: datetime, now: datetime
) -> ReminderStatus:
    if appointment.status == "cancelled":
        return ReminderStatus.CANCELLED
    # Already planned for this time: it is the sweep's to send, even if it just came due.
    if before is not None and before.status == ReminderStatus.PLANNED and before.due_at == due_at:
        return ReminderStatus.PLANNED
    # Never send late.
    return ReminderStatus.SKIPPED if due_at < now else ReminderStatus.PLANNED


# What a rule change does to the Dentist's Reminders, as counted in its preview. A change lands
# in a bucket only when it changes whether or when a Reminder goes out:
#   planned      new, or skipped/cancelled before, and now goes out
#   rescheduled  was planned, still goes out, at a new time
#   skipped      new, or was planned, and now too late to go out
#   cancelled    was planned, and now will not go out (cancelled Appointment, deleted rule)
# Other changes (a skipped or cancelled Reminder that stays unsent) are written but not counted.
PREVIEW_BUCKETS = ("planned", "rescheduled", "skipped", "cancelled")


def preview_bucket(change: ReminderChange) -> str | None:
    was_planned = change.before is not None and change.before.status == ReminderStatus.PLANNED
    if change.status == ReminderStatus.PLANNED:
        return "rescheduled" if was_planned else "planned"
    if change.status == ReminderStatus.SKIPPED and (was_planned or change.before is None):
        return "skipped"
    if change.status == ReminderStatus.CANCELLED and was_planned:
        return "cancelled"
    return None


def count_changes(changes: list[ReminderChange]) -> dict[str, int]:
    counts = dict.fromkeys(PREVIEW_BUCKETS, 0)
    for change in changes:
        bucket = preview_bucket(change)
        if bucket:
            counts[bucket] += 1
    return counts
