from typing import TYPE_CHECKING

from django.contrib import admin

from .models import DentalPlan

# django-types makes ModelAdmin generic, but Django's class can't be subscripted at runtime.
if TYPE_CHECKING:
    DentalPlanAdminBase = admin.ModelAdmin[DentalPlan]
else:
    DentalPlanAdminBase = admin.ModelAdmin


@admin.register(DentalPlan)
class DentalPlanAdmin(DentalPlanAdminBase):
    search_fields = ["name"]
