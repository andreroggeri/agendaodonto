from typing import TYPE_CHECKING

from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models

from patients.models import Patient

if TYPE_CHECKING:
    from django.db.models.manager import RelatedManager

    from reminders.models import Reminder

MIN_DURATION = 5
MAX_DURATION = 8 * 60
DEFAULT_DURATION = 30


class Appointment(models.Model):
    """A Patient's booked time with the Dentist. Overlapping Appointments are allowed."""

    class Status(models.TextChoices):
        # Set by hand by the Dentist. Patient replies never change it.
        PENDING = "pending", "Pendente"
        CONFIRMED = "confirmed", "Confirmada"
        NO_SHOW = "no_show", "Faltou"
        CANCELLED = "cancelled", "Cancelada"

    # PROTECT: a Patient with Appointments is never deleted.
    patient = models.ForeignKey(Patient, on_delete=models.PROTECT, related_name="appointments")
    start = models.DateTimeField(db_index=True)
    duration = models.PositiveSmallIntegerField(
        default=DEFAULT_DURATION,
        help_text="Minutes.",
        validators=[MinValueValidator(MIN_DURATION), MaxValueValidator(MAX_DURATION)],
    )
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.PENDING)

    if TYPE_CHECKING:  # reverse relation, for the type checker only
        reminders: RelatedManager[Reminder]

    class Meta:
        ordering = ["start", "id"]

    def __str__(self) -> str:
        return f"{self.patient} @ {self.start:%Y-%m-%d %H:%M}"
