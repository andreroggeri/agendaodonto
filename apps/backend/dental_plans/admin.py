from django.contrib import admin

from .models import DentalPlan


@admin.register(DentalPlan)
class DentalPlanAdmin(admin.ModelAdmin):
    search_fields = ["name"]
