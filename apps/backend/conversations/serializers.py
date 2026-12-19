from rest_framework import serializers

from appointments.models import Appointment
from cards.serializers import CardReadSerializer
from patients.models import Patient

from .models import ChatMessage, ClinicSettings, SuggestedReply

# Named in settings.ENUM_NAME_OVERRIDES, so the schema gets a clear enum name.
REPLY_ERROR_CODES = [
    "invalid_reply",
    "no_whatsapp",
    "messaging_unavailable",
    "messaging_timeout",
    "messaging_error",
    "stale_suggestion",
]


class ConversationAppointmentSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    start = serializers.DateTimeField(read_only=True)
    duration = serializers.IntegerField(read_only=True)
    status = serializers.ChoiceField(choices=Appointment.Status.choices, read_only=True)


class ConversationPatientSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    name = serializers.CharField(read_only=True)
    phone = serializers.CharField(read_only=True)
    sex = serializers.ChoiceField(choices=Patient.Sex.choices, read_only=True)
    dental_plan_name = serializers.CharField(allow_null=True, read_only=True)
    next_appointment = ConversationAppointmentSerializer(allow_null=True, read_only=True)
    recent_appointment = ConversationAppointmentSerializer(allow_null=True, read_only=True)


class ConversationLastMessageSerializer(serializers.ModelSerializer):
    class Meta:
        model = ChatMessage
        fields = ["text", "transcript", "type", "from_me", "timestamp"]
        read_only_fields = fields


class SuggestedReplySerializer(serializers.ModelSerializer):
    class Meta:
        model = SuggestedReply
        fields = ["id", "status", "draft_text", "abstention_reason", "category", "confidence"]
        read_only_fields = fields


class ConversationSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    remote_jid = serializers.CharField(read_only=True)
    phone = serializers.CharField(read_only=True)
    push_name = serializers.CharField(read_only=True)
    muted = serializers.BooleanField(read_only=True)
    awaiting_reply = serializers.BooleanField(
        read_only=True, help_text="Awaiting the Dentist's reply, or holding a card read to Salvar or Ignorar."
    )
    last_message_at = serializers.DateTimeField(allow_null=True, read_only=True)
    last_message = ConversationLastMessageSerializer(allow_null=True, read_only=True)
    patients = ConversationPatientSerializer(many=True, read_only=True)
    active_suggestion = SuggestedReplySerializer(allow_null=True, read_only=True)


class ConversationUpdateSerializer(serializers.Serializer):
    muted = serializers.BooleanField()


class ConversationSummarySerializer(serializers.Serializer):
    awaiting_reply_count = serializers.IntegerField(read_only=True)


class ChatMessageSerializer(serializers.ModelSerializer):
    card_read = CardReadSerializer(allow_null=True, read_only=True, help_text="Insurance card read from this image.")

    class Meta:
        model = ChatMessage
        fields = [
            "id",
            "external_id",
            "from_me",
            "type",
            "text",
            "transcript",
            "transcript_status",
            "source",
            "is_reminder",
            "timestamp",
            "card_read",
        ]
        read_only_fields = fields


class SendMessageSerializer(serializers.Serializer):
    text = serializers.CharField(allow_blank=False, trim_whitespace=True)
    suggestion_id = serializers.IntegerField(min_value=1, required=False)


class GenerateSuggestionSerializer(serializers.Serializer):
    hint = serializers.CharField(max_length=600, required=False, allow_blank=True, default="")

    def validate_hint(self, value: str) -> str:
        if len(value.splitlines()) > 1:
            raise serializers.ValidationError("A orientação deve ter apenas uma linha.")
        return value


class ReplyErrorSerializer(serializers.Serializer):
    code = serializers.ChoiceField(choices=REPLY_ERROR_CODES)
    detail = serializers.CharField(help_text="Message to show the Dentist.")


class ClinicSettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = ClinicSettings
        fields = ["clinic_faq", "style_profile", "style_profile_edited_by_user", "updated_at"]
        read_only_fields = ["style_profile_edited_by_user", "updated_at"]
