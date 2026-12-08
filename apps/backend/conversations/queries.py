"""Bulk enrichment queries for inbox conversations (constant query count, no N+1)."""

from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime
from typing import Any

from django.utils import timezone

from appointments.models import Appointment
from patients.models import Patient

from .models import ChatMessage, Conversation


def _appt_data(a: Appointment | None) -> dict[str, Any] | None:
    if a is None:
        return None
    return {"id": a.id, "start": a.start, "duration": a.duration, "status": a.status}


def _load_patients_by_phone(phones: set[str], now: datetime) -> dict[str, list[dict[str, Any]]]:
    if not phones:
        return {}
    patients = list(Patient.objects.filter(phone__in=phones).select_related("dental_plan"))
    if not patients:
        return {}
    pids = [p.id for p in patients]
    next_qs = Appointment.objects.filter(patient_id__in=pids, start__gte=now).exclude(
        status=Appointment.Status.CANCELLED
    )
    next_appts = {a.patient_id: a for a in next_qs.order_by("patient_id", "start", "id").distinct("patient_id")}
    recent_qs = Appointment.objects.filter(patient_id__in=pids, start__lt=now)
    recent_appts = {a.patient_id: a for a in recent_qs.order_by("patient_id", "-start", "-id").distinct("patient_id")}
    by_phone: defaultdict[str, list[dict[str, Any]]] = defaultdict(list)
    for p in patients:
        by_phone[p.phone].append(
            {
                "id": p.id,
                "name": p.name,
                "phone": p.phone,
                "sex": p.sex,
                "dental_plan_name": p.dental_plan.name if p.dental_plan else None,
                "next_appointment": _appt_data(next_appts.get(p.id)),
                "recent_appointment": _appt_data(recent_appts.get(p.id)),
            }
        )
    return dict(by_phone)


def enrich_conversations(conversations: Sequence[Conversation]) -> list[dict[str, Any]]:
    """Batch-load latest message, matched Patients, Dental plans, and Appointments in constant queries."""
    if not conversations:
        return []
    msg_qs = ChatMessage.objects.filter(conversation_id__in=[c.id for c in conversations])
    last_msgs = {
        m.conversation_id: m
        for m in msg_qs.order_by("conversation_id", "-timestamp", "-id").distinct("conversation_id")
    }
    patients_by_phone = _load_patients_by_phone({c.phone for c in conversations if c.phone}, timezone.now())
    return [
        {
            "id": c.id,
            "remote_jid": c.remote_jid,
            "phone": c.phone,
            "push_name": c.push_name,
            "muted": c.muted,
            "awaiting_reply": c.awaiting_reply,
            "last_message_at": c.last_message_at,
            "last_message": last_msgs.get(c.id),
            "patients": patients_by_phone.get(c.phone, []),
        }
        for c in conversations
    ]
