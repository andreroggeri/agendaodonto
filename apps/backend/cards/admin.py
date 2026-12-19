from typing import TYPE_CHECKING

from django.contrib import admin

from .models import CardRead

if TYPE_CHECKING:
    CardReadAdminBase = admin.ModelAdmin[CardRead]
else:
    CardReadAdminBase = admin.ModelAdmin


@admin.register(CardRead)
class CardReadAdmin(CardReadAdminBase):
    list_display = ["id", "created_at", "status", "match_kind", "plan_name", "patient", "attempts"]
    list_filter = ["status", "match_kind", "dental_plan"]
    raw_id_fields = ["patient", "candidates"]
    # What was read from the photo stays as read. The photo itself is never shown here.
    readonly_fields = [
        "message",
        "plan_name",
        "plan_text_read",
        "card_number",
        "beneficiary_name",
        "birth_date",
        "expiry",
        "product",
        "sex_guess",
        "photo_key",
        "attempts",
        "error",
        "created_at",
        "updated_at",
    ]

    def has_add_permission(self, request):
        # Reads come only from the pipeline: a hand-made one would have no photo behind it.
        return False
