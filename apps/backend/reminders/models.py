from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

from appointments.models import Appointment

from .messages import render_message
from .planning import ReminderStatus

MAX_LEAD_MINUTES = 30 * 24 * 60


class LiveRuleManager(models.Manager["ReminderRule"]):
    def get_queryset(self) -> models.QuerySet["ReminderRule"]:
        return super().get_queryset().filter(deleted_at__isnull=True)


class ReminderRule(models.Model):
    """When a Reminder goes out (minutes before the Appointment) and what it says.

    Deleting a rule only marks it deleted, so its sent Reminders keep their history.
    `objects` hides deleted rules, so nothing lists or plans them; `all_objects` and
    Reminder.rule (Django's base manager) still reach them.
    """

    lead_minutes = models.PositiveIntegerField(
        help_text="Minutes before the Appointment start.",
        validators=[MinValueValidator(1), MaxValueValidator(MAX_LEAD_MINUTES)],
    )
    # Placeholders {nome}, {data}, {hora}; filled in at send time.
    message = models.TextField()
    deleted_at = models.DateTimeField(null=True, blank=True, editable=False)

    objects = LiveRuleManager()
    # Must stay below `objects`: Django uses the first manager as the default.
    all_objects = models.Manager["ReminderRule"]()

    class Meta:
        ordering = ["-lead_minutes", "id"]

    def __str__(self) -> str:
        return f"{self.lead_minutes} min before"


class Reminder(models.Model):
    """One Appointment's Reminder for one Reminder rule. Planned by reminders.services."""

    Status = ReminderStatus

    appointment = models.ForeignKey(Appointment, on_delete=models.CASCADE, related_name="reminders")
    # PROTECT: rules are soft-deleted (see ReminderRule); a hard delete would lose sent history.
    rule = models.ForeignKey(ReminderRule, on_delete=models.PROTECT, related_name="reminders")
    due_at = models.DateTimeField(db_index=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.PLANNED)
    # Filled in by the send job (reminders.tasks). queued_at: when the sweep last queued it.
    queued_at = models.DateTimeField(null=True, blank=True, editable=False)
    sent_at = models.DateTimeField(null=True, blank=True)
    detail = models.TextField(blank=True, help_text="Error or note from the last send attempt.")

    class Meta:
        ordering = ["due_at", "id"]
        constraints = [
            models.UniqueConstraint(fields=["appointment", "rule"], name="one_reminder_per_appointment_and_rule"),
        ]

    def __str__(self) -> str:
        return f"{self.appointment} - {self.rule} ({self.status})"

    def message(self) -> str:
        """The rule's text filled in for this Appointment."""
        return render_message(self.rule.message, self.appointment.patient.name, self.appointment.start)
