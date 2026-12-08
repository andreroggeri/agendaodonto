from typing import TYPE_CHECKING

from django.contrib import admin
from django.http import HttpRequest

from .models import Appointment

# django-types makes ModelAdmin generic, but Django's class can't be subscripted at runtime.
if TYPE_CHECKING:
    AppointmentAdminBase = admin.ModelAdmin[Appointment]
else:
    AppointmentAdminBase = admin.ModelAdmin


@admin.register(Appointment)
class AppointmentAdmin(AppointmentAdminBase):
    """Read-only: Appointments change only through the API, where Reminder planning hooks in."""

    list_display = ["start", "patient", "duration", "status"]
    list_filter = ["status"]
    search_fields = ["patient__name"]
    date_hierarchy = "start"

    def has_add_permission(self, request: HttpRequest) -> bool:
        return False

    def has_change_permission(self, request: HttpRequest, obj: Appointment | None = None) -> bool:
        return False

    def has_delete_permission(self, request: HttpRequest, obj: Appointment | None = None) -> bool:
        return False
