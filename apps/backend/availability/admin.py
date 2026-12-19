from typing import TYPE_CHECKING

from django.contrib import admin

from .models import TimeOff, WorkingHours

# django-types makes ModelAdmin generic, but Django's class can't be subscripted at runtime.
if TYPE_CHECKING:
    WorkingHoursAdminBase = admin.ModelAdmin[WorkingHours]
    TimeOffAdminBase = admin.ModelAdmin[TimeOff]
else:
    WorkingHoursAdminBase = TimeOffAdminBase = admin.ModelAdmin


@admin.register(WorkingHours)
class WorkingHoursAdmin(WorkingHoursAdminBase):
    list_display = ["weekday", "start_time", "end_time"]


@admin.register(TimeOff)
class TimeOffAdmin(TimeOffAdminBase):
    list_display = ["label", "start_date", "end_date", "start_time", "end_time"]
