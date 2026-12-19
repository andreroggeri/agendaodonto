"""Bulk enrichment queries for inbox conversations (constant query count, no N+1)."""

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from django.db.models import BooleanField, Exists, ExpressionWrapper, F, OuterRef, Q, QuerySet, Window
from django.db.models.functions import RowNumber
from django.utils import timezone

from appointments.models import Appointment
from cards.models import CardRead
from patients.models import Patient

from .models import ACTIVE_SUGGESTION_STATUSES, ChatMessage, Conversation, SuggestedReply


def pending_card_reads() -> QuerySet[CardRead]:
    """Card reads waiting for Salvar or Ignorar. Their chat stays awaiting reply until then."""
    return CardRead.objects.filter(status=CardRead.Status.PENDING, auto_saved=False)


def with_needs_reply(queryset: QuerySet[Conversation]) -> QuerySet[Conversation]:
    """Alias ``needs_reply``: unmuted and awaiting a reply or holding a pending card read."""
    pending_card = Exists(pending_card_reads().filter(message__conversation=OuterRef("pk")))
    needs_reply = Q(muted=False) & (Q(awaiting_reply=True) | pending_card)
    return queryset.alias(needs_reply=ExpressionWrapper(needs_reply, output_field=BooleanField()))


def _appt_data(a: Appointment | None) -> dict[str, Any] | None:
    if a is None:
        return None
    return {"id": a.id, "start": a.start, "duration": a.duration, "status": a.status}


@dataclass(frozen=True)
class PatientAppointments:
    patient: Patient
    upcoming: list[Appointment]
    recent: list[Appointment]


def _appointments_by_patient(
    queryset: QuerySet[Appointment], ordering: tuple[str, str], limit: int
) -> dict[int, list[Appointment]]:
    if limit == 1:
        rows = queryset.order_by("patient_id", *ordering).distinct("patient_id")
    else:
        order_by = [F(field[1:]).desc() if field.startswith("-") else F(field).asc() for field in ordering]
        rows = (
            queryset.annotate(patient_rank=Window(RowNumber(), partition_by="patient_id", order_by=order_by))
            .filter(patient_rank__lte=limit)
            .order_by("patient_id", *ordering)
        )
    grouped: defaultdict[int, list[Appointment]] = defaultdict(list)
    for appointment in rows:
        grouped[appointment.patient_id].append(appointment)
    return grouped


def load_patients_by_phone(
    phones: set[str], now: datetime, *, appointment_limit: int = 1
) -> dict[str, list[PatientAppointments]]:
    if not phones:
        return {}
    patients = list(Patient.objects.filter(phone__in=phones).select_related("dental_plan"))
    if not patients:
        return {}
    appointments = Appointment.objects.filter(patient_id__in=[patient.id for patient in patients])
    upcoming = appointments.filter(start__gte=now).exclude(status=Appointment.Status.CANCELLED)
    recent = appointments.filter(start__lt=now)
    upcoming_by_patient = _appointments_by_patient(upcoming, ("start", "id"), appointment_limit)
    recent_by_patient = _appointments_by_patient(recent, ("-start", "-id"), appointment_limit)
    by_phone: defaultdict[str, list[PatientAppointments]] = defaultdict(list)
    for patient in patients:
        by_phone[patient.phone].append(
            PatientAppointments(patient, upcoming_by_patient[patient.id], recent_by_patient[patient.id])
        )
    return dict(by_phone)


def _inbox_patient(context: PatientAppointments) -> dict[str, Any]:
    patient = context.patient
    return {
        "id": patient.id,
        "name": patient.name,
        "phone": patient.phone,
        "sex": patient.sex,
        "dental_plan_name": patient.dental_plan.name if patient.dental_plan else None,
        "next_appointment": _appt_data(context.upcoming[0] if context.upcoming else None),
        "recent_appointment": _appt_data(context.recent[0] if context.recent else None),
    }


def enrich_conversations(conversations: Sequence[Conversation]) -> list[dict[str, Any]]:
    """Batch-load inbox context and active suggestions in constant queries."""
    if not conversations:
        return []
    msg_qs = ChatMessage.objects.filter(conversation_id__in=[c.id for c in conversations])
    last_msgs = {
        m.conversation_id: m
        for m in msg_qs.order_by("conversation_id", "-timestamp", "-id").distinct("conversation_id")
    }
    patients_by_phone = load_patients_by_phone({c.phone for c in conversations if c.phone}, timezone.now())
    active_suggestions = {
        suggestion.conversation_id: suggestion
        for suggestion in SuggestedReply.objects.filter(
            conversation_id__in=[c.id for c in conversations if not c.muted], status__in=ACTIVE_SUGGESTION_STATUSES
        )
        .select_related("action_appointment")
        .order_by("conversation_id", "-created_at", "-id")
        .distinct("conversation_id")
    }
    _load_action_targets(list(active_suggestions.values()))
    with_pending_card = set(
        pending_card_reads()
        .filter(message__conversation_id__in=[c.id for c in conversations if not c.muted])
        .values_list("message__conversation_id", flat=True)
    )
    return [
        {
            "id": c.id,
            "remote_jid": c.remote_jid,
            "phone": c.phone,
            "push_name": c.push_name,
            "muted": c.muted,
            "awaiting_reply": c.awaiting_reply or c.id in with_pending_card,
            "last_message_at": c.last_message_at,
            "last_message": last_msgs.get(c.id),
            "patients": [_inbox_patient(context) for context in patients_by_phone.get(c.phone, [])],
            "active_suggestion": active_suggestions.get(c.id),
        }
        for c in conversations
    ]


def _load_action_targets(suggestions: list[SuggestedReply]) -> None:
    """Batch-load the Appointment each move/cancel action is about, for the inbox card."""
    ids = {(s.action_proposed or {}).get("appointment_id") for s in suggestions} - {None}
    if not ids:
        return
    found = Appointment.objects.in_bulk(ids)
    for suggestion in suggestions:
        suggestion.action_target = found.get((suggestion.action_proposed or {}).get("appointment_id"))
