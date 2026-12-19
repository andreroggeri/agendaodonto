from typing import Any

from rest_framework import serializers

from patients.models import Patient

from .models import CardRead
from .review import save_refusal

# Named in settings.ENUM_NAME_OVERRIDES, so the schema gets a clear enum name.
REVIEW_ERROR_CODES = [
    "not_pending",
    "no_single_patient",
    "unknown_plan",
    "sex_required",
    "unknown_patient",
    "invalid_patient",
    "invalid_request",
]


class CardReadPatientSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    name = serializers.CharField(read_only=True)
    birth_date = serializers.DateField(read_only=True, allow_null=True)


class CardReadDentalPlanSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    name = serializers.CharField(read_only=True)


class CardReadSerializer(serializers.ModelSerializer):
    """What the review card in Mensagens shows. For a saved read, `patient` is who it was saved to."""

    patient = CardReadPatientSerializer(allow_null=True, read_only=True)
    candidates = CardReadPatientSerializer(
        many=True, read_only=True, help_text="Patients that matched equally (match_kind tie)."
    )
    dental_plan = CardReadDentalPlanSerializer(allow_null=True, read_only=True)
    sex_guess = serializers.ChoiceField(
        choices=Patient.Sex.choices, allow_blank=True, read_only=True, help_text="Empty when the model couldn't tell."
    )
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
            "candidates",
            "beneficiary_name",
            "sex_guess",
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


class NewPatientChoiceSerializer(serializers.Serializer):
    sex = serializers.ChoiceField(choices=Patient.Sex.choices)


class CardReadSaveSerializer(serializers.Serializer):
    """Who Salvar writes to. Empty: the matched Patient."""

    patient_id = serializers.IntegerField(required=False, help_text="Any existing Patient.")
    new_patient = NewPatientChoiceSerializer(
        required=False, help_text="Create the Patient from the card and the chat's phone."
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if "patient_id" in attrs and "new_patient" in attrs:
            raise serializers.ValidationError("Send patient_id or new_patient, not both.")
        return attrs


class CardReviewErrorSerializer(serializers.Serializer):
    code = serializers.ChoiceField(choices=REVIEW_ERROR_CODES)
    detail = serializers.CharField(help_text="Message to show the Dentist.")
