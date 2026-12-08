import phonenumbers
from rest_framework import serializers

from .models import Patient

PHONE_REGION = "BR"
INVALID_PHONE = "Telefone inválido. Use DDD e número, ex.: (11) 91234-5678."


def to_e164(phone: str) -> str:
    """A phone typed by the Dentist, in E.164. Numbers without a country code are Brazilian."""
    try:
        number = phonenumbers.parse(phone, PHONE_REGION)
    except phonenumbers.NumberParseException:
        raise serializers.ValidationError(INVALID_PHONE) from None
    if not phonenumbers.is_valid_number(number):
        raise serializers.ValidationError(INVALID_PHONE)
    return phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164)


class PatientSerializer(serializers.ModelSerializer):
    dental_plan_name = serializers.CharField(source="dental_plan.name", read_only=True, allow_null=True)

    class Meta:
        model = Patient
        fields = ["id", "name", "phone", "sex", "dental_plan", "dental_plan_name", "card_number"]

    def validate_phone(self, phone: str) -> str:
        return to_e164(phone)
