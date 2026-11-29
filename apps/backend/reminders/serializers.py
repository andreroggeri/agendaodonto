import re

from rest_framework import serializers

from .messages import PLACEHOLDERS
from .models import Reminder, ReminderRule

BRACED = re.compile(r"\{[^{}]+\}")


class ReminderRuleSerializer(serializers.ModelSerializer):
    class Meta:
        model = ReminderRule
        fields = ["id", "lead_minutes", "message"]

    def validate_message(self, message):
        unknown = [token for token in BRACED.findall(message) if token not in PLACEHOLDERS]
        if unknown:
            raise serializers.ValidationError(
                f"Use apenas {{nome}}, {{data}} e {{hora}}. Não reconhecido: {', '.join(unknown)}."
            )
        return message


class ReminderSerializer(serializers.ModelSerializer):
    """A Reminder as shown on its Appointment."""

    lead_minutes = serializers.IntegerField(source="rule.lead_minutes", read_only=True)

    class Meta:
        model = Reminder
        fields = ["id", "rule", "lead_minutes", "due_at", "status"]
        read_only_fields = fields
