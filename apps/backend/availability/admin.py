from typing import TYPE_CHECKING, Any

from django import forms
from django.contrib import admin
from django.db import connection
from django.http import HttpRequest

from .models import TimeOff, WorkingHours
from .views import WORKING_HOURS_LOCK_KEY

# django-types makes ModelAdmin and ModelForm generic, but Django's classes can't be subscripted at runtime.
if TYPE_CHECKING:
    WorkingHoursAdminBase = admin.ModelAdmin[WorkingHours]
    TimeOffAdminBase = admin.ModelAdmin[TimeOff]
    WorkingHoursFormBase = forms.ModelForm[WorkingHours]
else:
    WorkingHoursAdminBase = TimeOffAdminBase = admin.ModelAdmin
    WorkingHoursFormBase = forms.ModelForm


class WorkingHoursForm(WorkingHoursFormBase):
    class Meta:
        model = WorkingHours
        fields = ["weekday", "start_time", "end_time"]

    def clean(self) -> dict[str, Any]:
        # Runs before the model's overlap check, inside the admin's transaction: take the week PUT's lock so
        # two concurrent saves can't both pass the check.
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(%s)", [WORKING_HOURS_LOCK_KEY])
        return super().clean()


@admin.register(WorkingHours)
class WorkingHoursAdmin(WorkingHoursAdminBase):
    form = WorkingHoursForm
    list_display = ["weekday", "start_time", "end_time"]


@admin.register(TimeOff)
class TimeOffAdmin(TimeOffAdminBase):
    list_display = ["label", "start_date", "end_date", "start_time", "end_time"]

    def save_model(self, request: HttpRequest, obj: TimeOff, form: Any, change: bool) -> None:
        # A plain save() would re-insert a row deleted while this edit was in flight; force an UPDATE on change.
        obj.save(force_update=change)
