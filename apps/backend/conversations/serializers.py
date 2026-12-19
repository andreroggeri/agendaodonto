from typing import Any

from django.conf import settings
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from appointments.models import MAX_DURATION, MIN_DURATION, Appointment
from patients.models import Patient

from .models import ChatMessage, ClinicSettings, SuggestedReply
from .scheduling_action import ActionType
from .scheduling_execute import action_ran

# Named in settings.ENUM_NAME_OVERRIDES, so the schema gets a clear enum name.
REPLY_ERROR_CODES = [
    "invalid_reply",
    "no_whatsapp",
    "messaging_unavailable",
    "messaging_timeout",
    "messaging_error",
    "stale_suggestion",
    "action_failed",
]
ACTION_TYPES = [t.value for t in ActionType]  # named in settings.ENUM_NAME_OVERRIDES too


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


class SchedulingActionSerializer(serializers.Serializer):
    """A Draft's scheduling action (#472). Times are ISO 8601; the Dentist may edit them before sending."""

    type = serializers.ChoiceField(choices=ACTION_TYPES)
    duration = serializers.IntegerField(
        allow_null=True, min_value=MIN_DURATION, max_value=MAX_DURATION, help_text="Minutes."
    )
    patient_id = serializers.IntegerField(allow_null=True)
    new_patient = serializers.CharField(allow_null=True, allow_blank=True, max_length=100)
    appointment_id = serializers.IntegerField(allow_null=True)
    start = serializers.DateTimeField(allow_null=True)
    offered_times = serializers.ListField(child=serializers.DateTimeField())

    def to_internal_value(self, data: Any) -> dict[str, Any]:
        """The shape `execute_action` takes: times back to ISO strings."""
        values = super().to_internal_value(data)
        start = values.get("start")
        return {
            **{key: values.get(key) for key in ("type", "duration", "patient_id", "new_patient", "appointment_id")},
            "start": start.isoformat() if start else None,
            "offered_times": [time.isoformat() for time in values["offered_times"]],
        }


class SuggestedReplyActionSerializer(SchedulingActionSerializer):
    needs_patient = serializers.BooleanField(help_text="A book with no Patient picked: pick one before sending.")
    blocked_reason = serializers.CharField(help_text="Why the time can't be booked. Empty when it is free.")
    times_unverified = serializers.BooleanField(help_text="Some offered times failed the slot check.")
    outcome = serializers.ChoiceField(choices=SuggestedReply.ActionOutcome.choices, allow_blank=True)
    appointment = ConversationAppointmentSerializer(
        allow_null=True,
        help_text="For move and cancel: the Appointment as it is now. Once the action ran: the one it touched.",
    )


def _action_data(reply: SuggestedReply) -> dict[str, Any] | None:
    """The action to show: the proposed one, or once it ran (and the send may have failed) the final one."""
    if not settings.AI_SCHEDULING_ENABLED or reply.action_outcome == SuggestedReply.ActionOutcome.REMOVED:
        return None
    ran = action_ran(reply)
    values = reply.action_final if ran else reply.action_proposed
    if not isinstance(values, dict):
        return None
    appointment_id = values.get("appointment_id")
    target = reply.action_appointment if ran else getattr(reply, "action_target", None)
    if not ran and appointment_id is not None and target is None:
        target = Appointment.objects.filter(pk=appointment_id).first()
    return {
        **values,
        "needs_patient": values["type"] == ActionType.BOOK and not values["patient_id"] and not values["new_patient"],
        "blocked_reason": "" if ran else reply.action_blocked_reason,
        "times_unverified": reply.action_times_unverified,
        "outcome": reply.action_outcome,
        "appointment": target,
    }


class SuggestedReplySerializer(serializers.ModelSerializer):
    action = serializers.SerializerMethodField(help_text="Only while AI scheduling is on.")

    class Meta:
        model = SuggestedReply
        fields = ["id", "status", "draft_text", "abstention_reason", "category", "confidence", "action"]
        read_only_fields = fields

    def to_representation(self, instance: SuggestedReply) -> dict[str, Any]:
        data = super().to_representation(instance)  # its send failed after the action ran: show what a retry resends
        return {**data, "draft_text": instance.final_text} if action_ran(instance) and instance.final_text else data

    @extend_schema_field(SuggestedReplyActionSerializer(allow_null=True))
    def get_action(self, reply: SuggestedReply) -> dict[str, Any] | None:
        data = _action_data(reply)
        return None if data is None else SuggestedReplyActionSerializer(data).data


class ConversationSerializer(serializers.Serializer):
    id = serializers.IntegerField(read_only=True)
    remote_jid = serializers.CharField(read_only=True)
    phone = serializers.CharField(read_only=True)
    push_name = serializers.CharField(read_only=True)
    muted = serializers.BooleanField(read_only=True)
    awaiting_reply = serializers.BooleanField(read_only=True)
    last_message_at = serializers.DateTimeField(allow_null=True, read_only=True)
    last_message = ConversationLastMessageSerializer(allow_null=True, read_only=True)
    patients = ConversationPatientSerializer(many=True, read_only=True)
    active_suggestion = SuggestedReplySerializer(allow_null=True, read_only=True)


class ConversationUpdateSerializer(serializers.Serializer):
    muted = serializers.BooleanField()


class ConversationSummarySerializer(serializers.Serializer):
    awaiting_reply_count = serializers.IntegerField(read_only=True)


class ChatMessageSerializer(serializers.ModelSerializer):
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
        ]
        read_only_fields = fields


_FINAL_ACTION_HELP = "The Draft's action as sent: edited values, or null to drop it. Omitted: the action is not run."


class SendSuggestionSerializer(serializers.Serializer):
    action = SchedulingActionSerializer(required=False, allow_null=True, help_text=_FINAL_ACTION_HELP)


class SendMessageSerializer(SendSuggestionSerializer):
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
    appointment = ConversationAppointmentSerializer(
        required=False, help_text="Set when the send failed after the action booked, moved or cancelled it."
    )


class ClinicSettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = ClinicSettings
        fields = ["clinic_faq", "scheduling_rules", "style_profile", "style_profile_edited_by_user", "updated_at"]
        read_only_fields = ["style_profile_edited_by_user", "updated_at"]
