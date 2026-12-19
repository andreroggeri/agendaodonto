from rest_framework import serializers

from .models import CardRead
from .review import save_refusal

# Named in settings.ENUM_NAME_OVERRIDES, so the schema gets a clear enum name.
REVIEW_ERROR_CODES = ["not_pending", "no_single_patient", "unknown_plan"]


class CardReadPatientSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    name = serializers.CharField(read_only=True)


class CardReadDentalPlanSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    name = serializers.CharField(read_only=True)


class CardReadSerializer(serializers.ModelSerializer):
    """What the review card in Mensagens shows. For a saved read, `patient` is who it was saved to."""

    patient = CardReadPatientSerializer(allow_null=True, read_only=True)
    dental_plan = CardReadDentalPlanSerializer(allow_null=True, read_only=True)
    photo_available = serializers.SerializerMethodField()
    save_blocked_reason = serializers.SerializerMethodField(
        help_text="Why Salvar is disabled (pt-BR), or null when it is allowed."
    )

    class Meta:
        model = CardRead
        fields = [
            "id",
            "status",
            "match_kind",
            "patient",
            "plan_name",
            "dental_plan",
            "plan_text_read",
            "card_number",
            "birth_date",
            "expiry",
            "photo_available",
            "save_blocked_reason",
        ]
        read_only_fields = fields

    def get_photo_available(self, read: CardRead) -> bool:
        return bool(read.photo_key)

    def get_save_blocked_reason(self, read: CardRead) -> str | None:
        refusal = save_refusal(read)
        return refusal.detail if refusal else None


class CardReviewErrorSerializer(serializers.Serializer):
    code = serializers.ChoiceField(choices=REVIEW_ERROR_CODES)
    detail = serializers.CharField(help_text="Message to show the Dentist.")
