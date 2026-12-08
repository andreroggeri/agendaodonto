from django.db import models
from django.db.models.functions import Lower


class DentalPlan(models.Model):
    """A health insurance plan a Patient can belong to ("Convênio" in the UI)."""

    name = models.CharField(max_length=100)

    class Meta:
        ordering = [Lower("name")]
        constraints = [
            models.UniqueConstraint(Lower("name"), name="dental_plan_name_unique_ignoring_case"),
        ]

    def __str__(self) -> str:
        return self.name
