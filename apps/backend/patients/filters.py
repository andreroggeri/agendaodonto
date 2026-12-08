import re

import django_filters
from django.db.models import Q, QuerySet

from .models import Patient

# Fewer digits than this would match almost every phone (every one has "55" and "9").
MIN_PHONE_DIGITS = 4


class PatientFilter(django_filters.FilterSet):
    search = django_filters.CharFilter(method="filter_search", label="Name, phone digits or card number")

    class Meta:
        model = Patient
        fields = ["dental_plan"]

    def filter_search(self, queryset: QuerySet[Patient], name: str, value: str) -> QuerySet[Patient]:
        value = value.strip()
        if not value:
            return queryset
        # Unaccent applies to both sides: "jose" and "josé" find "José" and "Jose".
        matches = Q(name__unaccent__icontains=value) | Q(card_number__icontains=value)
        # Phones are stored as "+5511912345678": match the digits of "(11) 91234-5678".
        digits = re.sub(r"\D", "", value)
        if len(digits) >= MIN_PHONE_DIGITS:
            matches |= Q(phone__contains=digits)
        return queryset.filter(matches)
