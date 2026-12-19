from django.core.exceptions import ValidationError
from django.db import models


class Weekday(models.IntegerChoices):
    MONDAY = 0, "Segunda"
    TUESDAY = 1, "Terça"
    WEDNESDAY = 2, "Quarta"
    THURSDAY = 3, "Quinta"
    FRIDAY = 4, "Sexta"
    SATURDAY = 5, "Sábado"
    SUNDAY = 6, "Domingo"


END_TIME_ERROR = "O horário de fim deve ser depois do início."


class WorkingHours(models.Model):
    """One open time range on a weekday. A weekday with no ranges is closed; lunch is the gap between ranges."""

    weekday = models.PositiveSmallIntegerField(choices=Weekday.choices)
    start_time = models.TimeField()
    end_time = models.TimeField()

    class Meta:
        ordering = ["weekday", "start_time"]
        verbose_name_plural = "working hours"
        constraints = [
            models.CheckConstraint(
                condition=models.Q(start_time__lt=models.F("end_time")),
                name="working_hours_start_before_end",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.get_weekday_display()} {self.start_time:%H:%M}-{self.end_time:%H:%M}"

    def clean(self) -> None:
        # Covers the admin; the whole-week PUT checks overlaps within the payload instead.
        if self.start_time is None or self.end_time is None or self.weekday is None:
            return
        if self.start_time >= self.end_time:
            raise ValidationError({"end_time": END_TIME_ERROR})
        others = WorkingHours.objects.filter(
            weekday=self.weekday, start_time__lt=self.end_time, end_time__gt=self.start_time
        ).exclude(pk=self.pk)
        if others.exists():
            raise ValidationError(f"Os horários de {Weekday(self.weekday).label} se sobrepõem.")


class TimeOff(models.Model):
    """A time off ("ausência"): one continuous block from start_time on start_date to end_time on end_date.

    No time means the whole day.
    """

    start_date = models.DateField()
    end_date = models.DateField()
    start_time = models.TimeField(null=True, blank=True)
    end_time = models.TimeField(null=True, blank=True)
    label = models.CharField(max_length=100, blank=True, default="")

    class Meta:
        ordering = ["start_date", "start_time", "id"]
        verbose_name_plural = "time off"
        constraints = [
            models.CheckConstraint(
                condition=models.Q(start_date__lte=models.F("end_date")),
                name="time_off_start_date_not_after_end_date",
            ),
        ]

    def __str__(self) -> str:
        return f"{self.label or 'Ausência'} {self.start_date}-{self.end_date}"

    def clean(self) -> None:
        if self.start_date and self.end_date and self.end_date < self.start_date:
            raise ValidationError({"end_date": "A data de fim não pode ser antes do início."})
        if self.start_date == self.end_date and self.start_time and self.end_time and self.end_time <= self.start_time:
            raise ValidationError({"end_time": END_TIME_ERROR})
