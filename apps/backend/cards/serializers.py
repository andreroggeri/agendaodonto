from typing import Any

from django.utils import timezone
from rest_framework import serializers

from patients.models import Patient

from . import tasks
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
    "invalid_values",
    "invalid_request",
    "not_failed",
    "card_reading_off",
    "muted",
    "photo_expired",
    "photo_unavailable",
]


# Read fields that can come back empty, in the names the payload uses.
READ_FIELDS = ["card_number", "beneficiary_name", "birth_date", "expiry"]


class CardReadDentalPlanSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    name = serializers.CharField(read_only=True)


class CardReadPatientSerializer(serializers.Serializer):
    """A Patient with their current values, so the card can show "Atual → Novo" where they differ."""

    id = serializers.IntegerField(read_only=True)
    name = serializers.CharField(read_only=True)
    birth_date = serializers.DateField(read_only=True, allow_null=True)
    dental_plan = CardReadDentalPlanSerializer(allow_null=True, read_only=True)
    card_number = serializers.CharField(read_only=True)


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
        help_text="Why Salvar is disabled (pt-BR), or null when it is allowed. An unknown plan (outra) stays "
        "blocked until the Dentist picks a Dental plan, sent as values.dental_plan_id."
    )
    auto_saved = serializers.BooleanField(
        read_only=True, help_text="Saved without review: the Patient already had these values (já cadastrado)."
    )
    expired = serializers.SerializerMethodField(help_text="The card's expiry is before today (São Paulo).")
    retrying = serializers.BooleanField(
        source="is_retrying",
        read_only=True,
        help_text="Tentar novamente is running: show the reading state, not the failure.",
    )
    retry_available = serializers.SerializerMethodField(
        help_text="Show Tentar novamente: the read failed, its photo is still kept and card reading is on."
    )
    unreadable = serializers.SerializerMethodField(
        help_text="Fields that came back empty from the read: plan (no Dental plan and no text), card_number, "
        "beneficiary_name, birth_date, expiry."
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
            "auto_saved",
            "expired",
            "unreadable",
            "retrying",
            "retry_available",
        ]
        read_only_fields = fields

    def get_photo_available(self, read: CardRead) -> bool:
        return bool(read.photo_key)

    def get_retry_available(self, read: CardRead) -> bool:
        # photo_key is cleared when the photo expires; the retry itself checks the store.
        return (
            read.status == CardRead.Status.FAILED
            and not read.is_retrying
            and bool(read.photo_key)
            and tasks.is_enabled()
        )

    def get_expired(self, read: CardRead) -> bool:
        return read.expiry is not None and read.expiry < timezone.localdate()

    def get_unreadable(self, read: CardRead) -> list[str]:
        plan = ["plan"] if read.dental_plan_id is None and not read.plan_text_read.strip() else []
        return plan + [field for field in READ_FIELDS if getattr(read, field) in ("", None)]

    def get_save_blocked_reason(self, read: CardRead) -> str | None:
        refusal = save_refusal(read)
        return refusal.detail if refusal else None


class NewPatientChoiceSerializer(serializers.Serializer):
    sex = serializers.ChoiceField(choices=Patient.Sex.choices)


class CardValuesSerializer(serializers.Serializer):
    """The Dentist's edits. Each one sent replaces the read value; they are checked like the Patient form."""

    dental_plan_id = serializers.IntegerField(
        required=False, help_text="Picks the plan, also for a plan read as outra."
    )
    card_number = serializers.CharField(required=False, allow_blank=True)
    birth_date = serializers.DateField(required=False, allow_null=True)


class CardReadSaveSerializer(serializers.Serializer):
    """Who Salvar writes to, and any edited values. No patient_id or new_patient: the matched Patient."""

    patient_id = serializers.IntegerField(required=False, help_text="Any existing Patient.")
    new_patient = NewPatientChoiceSerializer(
        required=False, help_text="Create the Patient from the card and the chat's phone."
    )
    values = CardValuesSerializer(required=False)

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if "patient_id" in attrs and "new_patient" in attrs:
            raise serializers.ValidationError("Send patient_id or new_patient, not both.")
        return attrs


class CardReviewErrorSerializer(serializers.Serializer):
    code = serializers.ChoiceField(choices=REVIEW_ERROR_CODES)
    detail = serializers.CharField(help_text="Message to show the Dentist.")
