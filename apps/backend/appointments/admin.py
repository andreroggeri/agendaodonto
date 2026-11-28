from django.contrib import admin

from .models import Appointment


@admin.register(Appointment)
class AppointmentAdmin(admin.ModelAdmin):
    list_display = ["start", "patient", "duration", "status"]
    list_filter = ["status"]
    search_fields = ["patient__name"]
    date_hierarchy = "start"
