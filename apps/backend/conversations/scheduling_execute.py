"""Carries out a Draft's scheduling action when the Dentist sends it (#472).

The send endpoint calls `execute_action` before sending the text: it books, moves or cancels inside one
transaction, re-checking the slot at that moment. On `ActionError` nothing is written and nothing should be sent.
"""

from datetime import datetime
from typing import Any

from django.db import connection, transaction
from django.utils import timezone

from appointments.models import DEFAULT_DURATION, Appointment
from patients.models import Patient
from reminders.services import plan_for_appointment

from .models import Conversation, SuggestedReply, normalize_phone
from .scheduling_action import ActionType, SchedulingAction, _duration, _Invalid, _time, check_action

_Outcome = SuggestedReply.ActionOutcome
_DONE = (_Outcome.ACCEPTED, _Outcome.EDITED, _Outcome.REMOVED)
# One Postgres advisory lock for every Draft that books or moves, so two sends can't both pass the slot check.
# Manual Agenda writes don't take it: overlaps are allowed there.
_SCHEDULING_LOCK = 472


class ActionError(Exception):
    """The action can't be carried out; nothing was written. The message is PT-BR, for the Dentist."""


# A superseded or answered-elsewhere Draft drops its action with it: it is never run later.
_CLOSED = (SuggestedReply.Status.SUPERSEDED, SuggestedReply.Status.REPLIED_ELSEWHERE)


def action_ran(reply: SuggestedReply) -> bool:
    """Whether the action was booked, moved or cancelled; a send retry must then repeat the same values."""
    return reply.action_outcome in (_Outcome.ACCEPTED, _Outcome.EDITED)


def execute_action(reply: SuggestedReply, final: dict[str, Any] | None) -> Appointment | None:
    """Carry out the final action values the Dentist sends (None: she removed the action).

    `final` has the shape of the model's `scheduling` value. The type can't change; for move/cancel the
    Appointment must be the proposed one, for book any Patient may be picked. Returns the Appointment
    booked, moved or cancelled. A reply already executed is not executed again: the same values (a send retry)
    return its Appointment; other values raise `ActionError`, as the Appointment must then change in the Agenda.
    """
    with transaction.atomic():
        locked = SuggestedReply.objects.select_for_update().select_related("conversation").get(pk=reply.pk)
        if locked.action_outcome in _DONE:
            if not _same(final, locked.action_final):
                raise ActionError(_already_done(locked.action_appointment))
            return locked.action_appointment
        if locked.status in _CLOSED:
            raise ActionError("Esta sugestão não está mais disponível.")
        proposed = locked.action_proposed
        if final is None:
            if proposed is not None:
                _record(locked, None, _Outcome.REMOVED, None)
            return None
        if isinstance(proposed, dict) and proposed.get("type") in (ActionType.BOOK, ActionType.MOVE):
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_advisory_xact_lock(%s)", [_SCHEDULING_LOCK])
        action, failed_offers = _check(final, proposed, locked.conversation)
        appointment = _apply(action, locked)
        outcome = _Outcome.ACCEPTED if action.to_json() == proposed else _Outcome.EDITED
        locked.action_times_unverified = bool(failed_offers)  # offers reserve nothing: sent anyway, but flagged
        _record(locked, action, outcome, appointment)
    reply.action_final, reply.action_outcome = locked.action_final, locked.action_outcome
    reply.action_appointment, reply.action_times_unverified = locked.action_appointment, locked.action_times_unverified
    return appointment


def _check(
    final: dict[str, Any], proposed: dict[str, Any] | None, conversation: Conversation
) -> tuple[SchedulingAction, tuple[datetime, ...]]:
    """The action to carry out, and the offered times that fail the slot check."""
    if proposed is None or not isinstance(final, dict) or final.get("type") != proposed.get("type"):
        raise ActionError("Ação de agendamento inválida.")
    patient_id = final.get("patient_id")
    known = Patient.objects.filter(pk=patient_id) if type(patient_id) is int else Patient.objects.none()
    patients = set(known.values_list("pk", flat=True))
    appointment_id = proposed.get("appointment_id")
    appointments = {appointment_id} if appointment_id is not None else ()
    if appointment_id is not None:  # lock it so a parallel edit can't slip in between check and write
        appointment = Appointment.objects.select_for_update().filter(pk=appointment_id).first()
        if appointment is None or appointment.status == Appointment.Status.CANCELLED:
            raise ActionError("Essa consulta foi cancelada ou não existe mais.")
        if not conversation.matched_patients().filter(pk=appointment.patient_id).exists():
            raise ActionError("Essa consulta não é mais deste paciente.")  # reassigned in the Agenda since
    check = check_action(final, patient_ids=patients, appointment_ids=appointments)
    if check.action is None:
        raise ActionError("Ação de agendamento inválida.")
    if check.action.needs_patient:
        raise ActionError("Escolha o paciente antes de agendar.")
    if check.blocked:
        raise ActionError(check.blocked_reason)
    return check.action, check.failed_offered_times


def _apply(action: SchedulingAction, reply: SuggestedReply) -> Appointment | None:
    if action.type == ActionType.OFFER_TIMES:
        return None
    if action.type == ActionType.CANCEL:
        appointment = Appointment.objects.get(pk=action.appointment_id)
        appointment.status = Appointment.Status.CANCELLED
    elif action.start is None:  # parsing always gives book and move a start
        raise ActionError("Ação de agendamento inválida.")
    elif action.type == ActionType.BOOK:
        appointment = Appointment(patient=_patient(action, reply), start=action.start, duration=action.duration)
    else:  # move
        appointment = Appointment.objects.get(pk=action.appointment_id)
        appointment.start, appointment.duration = action.start, action.duration
        appointment.status = Appointment.Status.PENDING
    appointment.save()
    # As a manual edit through the API does: Reminders follow the new time or the cancellation.
    plan_for_appointment(appointment)
    return appointment


def _patient(action: SchedulingAction, reply: SuggestedReply) -> Patient:
    if action.patient_id is not None:
        return Patient.objects.get(pk=action.patient_id)
    phone = normalize_phone(reply.conversation.phone)
    if not phone:
        raise ActionError("Conversa sem telefone.")
    if (limit := Patient._meta.get_field("name").max_length) and len(action.new_patient) > limit:
        raise ActionError("O nome do paciente é longo demais.")
    return Patient.objects.create(name=action.new_patient, phone=phone)


def _record(reply: SuggestedReply, action: SchedulingAction | None, outcome: _Outcome, appointment: Appointment | None):
    reply.action_final = action.to_json() if action else None
    reply.action_outcome = outcome
    reply.action_appointment = appointment
    reply.save(
        update_fields=["action_final", "action_outcome", "action_appointment", "action_times_unverified", "updated_at"]
    )


def _same(final: dict[str, Any] | None, done: dict[str, Any] | None) -> bool:
    """Whether a re-sent action has the values already carried out (`done` is in `to_json()` form)."""
    if final is None or done is None:
        return final is None and done is None
    try:
        return _normalized(final, done["duration"]) == done
    except (_Invalid, ValueError, AttributeError):
        return False


def _normalized(final: dict[str, Any], duration: int) -> dict[str, Any]:
    """`final` in `to_json()` form, keeping only what its type uses, as parsing does. Reads no rows.

    A missing duration falls back as parsing does: the Appointment's (`duration`) for move/cancel, else the default.
    """
    kind = ActionType(final.get("type"))
    if kind in (ActionType.BOOK, ActionType.OFFER_TIMES):
        duration = DEFAULT_DURATION
    start = _time(final.get("start")) if kind in (ActionType.BOOK, ActionType.MOVE) else None
    patient_id = final.get("patient_id") if kind == ActionType.BOOK else None
    new_patient = final.get("new_patient") if kind == ActionType.BOOK and patient_id is None else None
    appointment_id = final.get("appointment_id") if kind in (ActionType.MOVE, ActionType.CANCEL) else None
    offered = final.get("offered_times") if kind == ActionType.OFFER_TIMES else []
    if not isinstance(offered, list) or any(_not_id(v) for v in (patient_id, appointment_id)):
        raise ValueError("malformed")  # first execution would refuse it, so it isn't the same action
    action = SchedulingAction(
        kind,
        _duration(final, duration),
        patient_id=patient_id,
        new_patient=new_patient.strip() if isinstance(new_patient, str) else "",
        appointment_id=appointment_id,
        start=start,
        offered_times=tuple(_time(t) for t in offered),
    )
    return action.to_json()


def _not_id(value: object) -> bool:
    return value is not None and (not isinstance(value, int) or isinstance(value, bool))


def _already_done(appointment: Appointment | None) -> str:
    if appointment is None:
        return "Esta resposta já foi enviada com outra ação de agendamento. Para mudar, use a Agenda."
    start = timezone.localtime(appointment.start)
    return f"A ação já foi feita: consulta de {appointment.patient.name} em {start:%d/%m às %H:%M}. Para mudar, use a Agenda."
