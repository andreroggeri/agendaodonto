from django.contrib import admin

from .models import Reminder, ReminderRule


@admin.register(ReminderRule)
class ReminderRuleAdmin(admin.ModelAdmin):
    list_display = ["lead_minutes", "message"]


@admin.register(Reminder)
class ReminderAdmin(admin.ModelAdmin):
    list_display = ["due_at", "appointment", "rule", "status", "sent_at"]
    list_filter = ["status", "rule"]
    date_hierarchy = "due_at"
    raw_id_fields = ["appointment"]
    # The rule may be deleted (hidden from the default manager), so it cannot be a choice here.
    readonly_fields = ["rule"]
