from typing import TYPE_CHECKING

from django.contrib import admin

from .models import Reminder, ReminderRule

# django-types makes ModelAdmin generic, but Django's class can't be subscripted at runtime.
if TYPE_CHECKING:
    ReminderRuleAdminBase = admin.ModelAdmin[ReminderRule]
    ReminderAdminBase = admin.ModelAdmin[Reminder]
else:
    ReminderRuleAdminBase = admin.ModelAdmin
    ReminderAdminBase = admin.ModelAdmin


@admin.register(ReminderRule)
class ReminderRuleAdmin(ReminderRuleAdminBase):
    list_display = ["lead_minutes", "message"]


@admin.register(Reminder)
class ReminderAdmin(ReminderAdminBase):
    list_display = ["due_at", "appointment", "rule", "status", "sent_at"]
    list_filter = ["status", "rule"]
    date_hierarchy = "due_at"
    raw_id_fields = ["appointment"]
    # The rule may be deleted (hidden from the default manager), so it cannot be a choice here.
    readonly_fields = ["rule"]
