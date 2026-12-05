"""Writes the plan from reminders.planning to the database. Call inside a transaction."""

from django.db import transaction
from django.utils import timezone

from appointments.models import Appointment

from .models import Reminder, ReminderRule
from .planning import plan_reminders


def plan_for_appointment(appointment, now=None):
    """Bring this Appointment's Reminders in line with it and every Reminder rule."""
    now = now or timezone.now()
    with transaction.atomic():
        reminders = list(Reminder.objects.select_for_update().filter(appointment=appointment))
        rules = list(ReminderRule.objects.all())
        _write(appointment, plan_reminders(appointment, rules, reminders, now))


def changes_for_rule(rule, now=None, lock=False):
    """What re-planning this rule would change, per future Appointment. Writes nothing.

    Returns [(appointment, [ReminderChange, ...]), ...] for Appointments with changes. `rule` may
    be an unsaved copy with a new lead time (the rule-change preview). With `lock`, the rule's
    Reminders are locked (not their Appointments); call it inside a transaction then.
    """
    now = now or timezone.now()
    reminders = Reminder.objects.filter(rule=rule, appointment__start__gt=now)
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


def plan_for_rule(rule, now=None):
    """Plan or re-plan this rule's Reminders for every future Appointment."""
    with transaction.atomic():
        for appointment, changes in changes_for_rule(rule, now, lock=True):
            _write(appointment, changes)


def _write(appointment, changes):
    for change in changes:
        if change.before is None:
            Reminder.objects.create(
                appointment=appointment, rule_id=change.rule_id, due_at=change.due_at, status=change.status
            )
        else:
            change.before.due_at = change.due_at
            change.before.status = change.status
            change.before.save(update_fields=["due_at", "status"])
