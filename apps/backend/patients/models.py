from typing import TYPE_CHECKING

from django.db import models
from django.db.models.functions import Lower

from dental_plans.models import DentalPlan

if TYPE_CHECKING:
    from django.db.models.manager import RelatedManager

    from appointments.models import Appointment


class Patient(models.Model):
    """A person treated by the Dentist, reached through WhatsApp."""

    class Sex(models.TextChoices):
        FEMALE = "F", "Feminino"
        MALE = "M", "Masculino"

    name = models.CharField(max_length=100)
    # E.164 when saved through the API. No database check on the format: the legacy import
    # stores numbers it cannot parse as they are. Several Patients may share a number.
    phone = models.CharField(max_length=32)
    sex = models.CharField(max_length=1, choices=Sex.choices)
    # PROTECT: deleting a Dental plan must never delete its Patients.
    dental_plan = models.ForeignKey(
        DentalPlan, null=True, blank=True, on_delete=models.PROTECT, related_name="patients"
    )
    card_number = models.CharField(max_length=50, blank=True)
    birth_date = models.DateField(null=True, blank=True)

    if TYPE_CHECKING:  # reverse relation, for the type checker only
        appointments: RelatedManager[Appointment]

    class Meta:
        ordering = [Lower("name"), "id"]

    def __str__(self) -> str:
        return self.name
