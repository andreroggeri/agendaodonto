import re

import django_filters
from django import forms
from django.db import models
from django.db.models import Q, QuerySet

from patients.filters import MIN_PHONE_DIGITS
from patients.models import Patient

from .models import Conversation


class InboxFilter(models.TextChoices):
    ALL = "all", "Todas"
    AWAITING_REPLY = "awaiting_reply", "Aguardando resposta"
    MUTED = "muted", "Silenciadas"


class _IntegerFilter(django_filters.Filter):
    field_class = forms.IntegerField


class ConversationFilter(django_filters.FilterSet):
    filter = django_filters.ChoiceFilter(choices=InboxFilter.choices, method="filter_inbox", label="Inbox filter")
    search = django_filters.CharFilter(method="filter_search", label="Push name, phone digits or Patient name")
    patient_id = _IntegerFilter(method="filter_patient_id", label="Match conversations by Patient ID")

    class Meta:
        model = Conversation
        fields: list[str] = []

    def filter_queryset(self, queryset: QuerySet[Conversation]) -> QuerySet[Conversation]:
        queryset = super().filter_queryset(queryset)
        if self.form.cleaned_data.get("filter") or self.form.cleaned_data.get("patient_id") is not None:
            return queryset
        return queryset.filter(muted=False)

    def filter_inbox(self, queryset: QuerySet[Conversation], name: str, value: str) -> QuerySet[Conversation]:
        criteria = {
            InboxFilter.MUTED: {"muted": True},
            InboxFilter.AWAITING_REPLY: {"needs_reply": True},  # aliased by queries.with_needs_reply
        }
        return queryset.filter(**criteria.get(value, {"muted": False}))

    def filter_search(self, queryset: QuerySet[Conversation], name: str, value: str) -> QuerySet[Conversation]:
        value = value.strip()
        if not value:
            return queryset
        phones = Patient.objects.filter(name__unaccent__icontains=value).exclude(phone="").values("phone")
        matches = Q(push_name__unaccent__icontains=value) | Q(phone__in=phones)
        digits = re.sub(r"\D", "", value)
        if len(digits) >= MIN_PHONE_DIGITS:
            matches |= Q(phone__contains=digits)
        return queryset.filter(matches)

    def filter_patient_id(self, queryset: QuerySet[Conversation], name: str, value: int) -> QuerySet[Conversation]:
        phone = Patient.objects.filter(pk=value).values_list("phone", flat=True).first()
        return queryset.filter(phone=phone) if phone else queryset.none()
