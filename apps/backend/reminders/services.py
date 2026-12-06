"""Writes the plan from reminders.planning to the database. Call inside a transaction."""

from datetime import datetime
from typing import cast

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from appointments.models import Appointment

from .models import Reminder, ReminderRule
from .planning import ReminderChange, ReminderStatus, count_changes, plan_reminders


def plan_for_appointment(appointment: Appointment, now: datetime | None = None) -> None:
    """Bring this Appointment's Reminders in line with it and every Reminder rule."""
    now = now or timezone.now()
    with transaction.atomic():
        reminders = list(Reminder.objects.select_for_update().filter(appointment=appointment))
        rules = list(ReminderRule.objects.all())  # deleted rules excluded
        _write(appointment, plan_reminders(appointment, rules, reminders, now))


def changes_for_rule(
    rule: ReminderRule, now: datetime | None = None, lock: bool = False
) -> list[tuple[Appointment, list[ReminderChange]]]:
    """What re-planning this rule would change, per future Appointment. Writes nothing.

    Returns [(appointment, [ReminderChange, ...]), ...] for Appointments with changes. `rule` may
    be an unsaved copy with a new lead time, or a new unsaved rule (the previews). With `lock`, the rule's
    Reminders are locked (not their Appointments); call it inside a transaction then.
    """
    now = now or timezone.now()
    reminders = Reminder.objects.filter(rule_id=rule.pk, appointment__start__gt=now)
    if lock:
        reminders = reminders.select_for_update(of=("self",))
    existing = {reminder.appointment_id: reminder for reminder in reminders}
    result = []
    for appointment in Appointment.objects.filter(start__gt=now):
        before = [existing[appointment.pk]] if appointment.pk in existing else []
        changes = plan_reminders(appointment, [rule], before, now)
        if changes:
            result.append((appointment, changes))
    return result


def plan_for_rule(rule: ReminderRule, now: datetime | None = None) -> None:
    """Plan or re-plan this rule's Reminders for every future Appointment."""
    with transaction.atomic():
        for appointment, changes in changes_for_rule(rule, now, lock=True):
            _write(appointment, changes)


def preview_rule(rule: ReminderRule, now: datetime | None = None) -> dict[str, int]:
    """Counts per preview bucket (see planning.preview_bucket) for saving `rule`. Writes nothing."""
    return count_changes([change for _, changes in changes_for_rule(rule, now) for change in changes])


def _changes_for_delete(rule: ReminderRule, now: datetime, lock: bool = False) -> list[ReminderChange]:
    # Every planned Reminder of the rule, past Appointments included, so none may go out. Skipped
    # ones never go out; only future ones change, so past Appointments keep their history.
    reminders = Reminder.objects.filter(
        Q(status=ReminderStatus.PLANNED) | Q(status=ReminderStatus.SKIPPED, appointment__start__gt=now), rule=rule
    )
    if lock:
        reminders = reminders.select_for_update(of=("self",))
    return [ReminderChange(rule.pk, r.due_at, ReminderStatus.CANCELLED, r) for r in reminders]


def preview_delete(rule: ReminderRule, now: datetime | None = None) -> dict[str, int]:
    """Counts per preview bucket for deleting `rule`. Writes nothing."""
    return count_changes(_changes_for_delete(rule, now or timezone.now()))


def delete_rule(rule: ReminderRule, now: datetime | None = None) -> None:
    """Cancel the rule's unsent Reminders and mark it deleted. Sent Reminders keep it."""
    now = now or timezone.now()
    with transaction.atomic():
        changes = _changes_for_delete(rule, now, lock=True)
        unsent = [change.before.pk for change in changes if change.before is not None]
        Reminder.objects.filter(pk__in=unsent).update(status=ReminderStatus.CANCELLED)
        rule.deleted_at = now
        rule.save(update_fields=["deleted_at"])


def _write(appointment: Appointment, changes: list[ReminderChange]) -> None:
    for change in changes:
        if change.before is None:
            Reminder.objects.create(
                appointment=appointment, rule_id=change.rule_id, due_at=change.due_at, status=change.status
            )
        else:
            # Planning only needs ReminderLike; the changes written here always hold Reminders.
            before = cast(Reminder, change.before)
            before.due_at = change.due_at
            before.status = change.status
            # A new time or status needs a fresh send; let the next sweep queue it again.
            before.queued_at = None
            before.save(update_fields=["due_at", "status", "queued_at"])
