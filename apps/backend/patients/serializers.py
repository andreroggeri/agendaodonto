import datetime

import phonenumbers
from django.utils import timezone
from rest_framework import serializers

from .models import Patient

PHONE_REGION = "BR"
INVALID_PHONE = "Telefone inválido. Use DDD e número, ex.: (11) 91234-5678."
FUTURE_BIRTH_DATE = "A data de nascimento não pode ser no futuro."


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
        fields = ["id", "name", "phone", "sex", "dental_plan", "dental_plan_name", "card_number", "birth_date"]

    def validate_phone(self, phone: str) -> str:
        return to_e164(phone)

    def validate_birth_date(self, birth_date: datetime.date | None) -> datetime.date | None:
        # The practice's local date: the server runs in UTC, the Dentist in São Paulo.
        if birth_date is not None and birth_date > timezone.localdate():
            raise serializers.ValidationError(FUTURE_BIRTH_DATE)
        return birth_date
