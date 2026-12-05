from django.contrib import admin

from .models import Appointment


@admin.register(Appointment)
class AppointmentAdmin(admin.ModelAdmin):
    """Read-only: Appointments change only through the API, where Reminder planning hooks in."""

    list_display = ["start", "patient", "duration", "status"]
    list_filter = ["status"]
    search_fields = ["patient__name"]
    date_hierarchy = "start"

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
