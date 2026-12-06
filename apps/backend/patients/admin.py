from typing import TYPE_CHECKING

from django.contrib import admin

from .models import Patient

# django-types makes ModelAdmin generic, but Django's class can't be subscripted at runtime.
if TYPE_CHECKING:
    PatientAdminBase = admin.ModelAdmin[Patient]
else:
    PatientAdminBase = admin.ModelAdmin


@admin.register(Patient)
class PatientAdmin(PatientAdminBase):
    list_display = ["name", "phone", "dental_plan"]
    search_fields = ["name", "phone", "card_number"]
