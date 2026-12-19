"""The optional scheduling action on a suggested-reply Draft (#207, #472): its shape and its checks.

The model may return one action with its Draft. This module turns that raw JSON into a `SchedulingAction`
and checks it: IDs must come from the lists sent to the model, and every time must pass `check_slot`.
A Draft with `needs_dentist` has no action; the pipeline passes None for it.
"""

from collections.abc import Collection
from dataclasses import dataclass, field
from datetime import datetime
from enum import StrEnum
from typing import Any

from django.utils import timezone

from appointments.models import DEFAULT_DURATION, Appointment
from availability.checks import Blocker, SlotCheck, check_slot
from reminders.messages import PRACTICE_TIMEZONE


class ActionType(StrEnum):
    BOOK = "book"
    MOVE = "move"
    CANCEL = "cancel"
    OFFER_TIMES = "offer_times"


_NULLABLE_INT = {"type": ["integer", "null"]}
_NULLABLE_STR = {"type": ["string", "null"]}

# The optional `scheduling` field of the suggested-reply JSON schema. Strict mode needs every key, so
# "no action" is null and unused keys are null (or an empty list).
SCHEDULING_SCHEMA: dict[str, Any] = {
    "anyOf": [
        {"type": "null"},
        {
            "type": "object",
            "properties": {
                "type": {"type": "string", "enum": [t.value for t in ActionType]},
                "patient_id": _NULLABLE_INT,
                "new_patient": _NULLABLE_STR,
                "appointment_id": _NULLABLE_INT,
                "start": {**_NULLABLE_STR, "description": "ISO 8601, horário de São Paulo"},
                "offered_times": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["type", "patient_id", "new_patient", "appointment_id", "start", "offered_times"],
            "additionalProperties": False,
        },
    ]
}


@dataclass(frozen=True)
class SchedulingAction:
    """A well-formed action. `patient_id` or `new_patient` only for `book`; `appointment_id` for move/cancel."""

    type: ActionType
    patient_id: int | None = None
    new_patient: str = ""
    appointment_id: int | None = None
    start: datetime | None = None
    offered_times: tuple[datetime, ...] = ()

    def to_json(self) -> dict[str, Any]:
        return {
            "type": self.type.value,
            "patient_id": self.patient_id,
            "new_patient": self.new_patient or None,
            "appointment_id": self.appointment_id,
            "start": _iso(self.start) if self.start else None,
            "offered_times": [_iso(t) for t in self.offered_times],
        }


@dataclass(frozen=True)
class ActionCheck:
    """What the checks found. `action` is None when there was none or it was dropped (`invalid_reason`).

    `blocked_reason` is set when a book/move time clashes: the action is kept, but booking is blocked.
    `failed_offered_times` lists offered times that are not free: the pipeline regenerates once on these.
    """

    action: SchedulingAction | None = None
    invalid_reason: str = ""
    blocked_reason: str = ""
    failed_offered_times: tuple[datetime, ...] = field(default=())

    @property
    def blocked(self) -> bool:
        return bool(self.blocked_reason)


class _Invalid(Exception):
    pass


def check_action(raw: object, *, patient_ids: Collection[int], appointment_ids: Collection[int]) -> ActionCheck:
    """Parse and check the model's raw `scheduling` value against the Patient and Appointment IDs sent to it."""
    if raw is None:
        return ActionCheck()
    try:
        action = _parse(raw, patient_ids=patient_ids, appointment_ids=appointment_ids)
    except _Invalid as error:
        return ActionCheck(invalid_reason=str(error))
    if action.type == ActionType.OFFER_TIMES:
        failed = tuple(t for t in action.offered_times if not check_slot(t, DEFAULT_DURATION).ok)
        return ActionCheck(action, failed_offered_times=failed)
    if action.start is None:  # cancel
        return ActionCheck(action)
    moved = Appointment.objects.get(pk=action.appointment_id) if action.type == ActionType.MOVE else None
    duration = moved.duration if moved else DEFAULT_DURATION
    return ActionCheck(action, blocked_reason=blocked_reason(check_slot(action.start, duration, moved)))


def blocked_reason(check: SlotCheck) -> str:
    """Why a slot can't be booked, in PT-BR for the Draft card. Empty when it is free."""
    match check.blocked_by:
        case None:
            return ""
        case Blocker.PAST:
            return "Esse horário já passou."
        case Blocker.CLOSED:
            return "Fora do horário de atendimento."
        case Blocker.TIME_OFF:
            label = check.time_off.label if check.time_off else ""
            return f"Ausência: {label}." if label else "Horário em uma ausência."
        case Blocker.APPOINTMENT:
            clash = check.appointment
            if clash is None:
                return "Conflita com outra consulta."
            return f"Conflita com a consulta de {clash.patient.name} às {timezone.localtime(clash.start):%H:%M}."


def _parse(raw: object, *, patient_ids: Collection[int], appointment_ids: Collection[int]) -> SchedulingAction:
    if not isinstance(raw, dict):
        raise _Invalid("not an object")
    try:
        kind = ActionType(raw.get("type"))
    except ValueError:
        raise _Invalid("unknown type") from None
    if kind == ActionType.OFFER_TIMES:
        times = raw.get("offered_times")
        if not isinstance(times, list) or not times:
            raise _Invalid("no offered times")
        return SchedulingAction(kind, offered_times=tuple(_time(t) for t in times))
    if kind == ActionType.BOOK:
        patient_id, new_patient = raw.get("patient_id"), raw.get("new_patient")
        if patient_id is not None:
            known = _known(patient_id, patient_ids, "Patient")
            return SchedulingAction(kind, patient_id=known, start=_time(raw.get("start")))
        if not isinstance(new_patient, str) or not new_patient.strip():
            raise _Invalid("no Patient")
        return SchedulingAction(kind, new_patient=new_patient.strip(), start=_time(raw.get("start")))
    appointment_id = _known(raw.get("appointment_id"), appointment_ids, "Appointment")
    if not Appointment.objects.filter(pk=appointment_id).exclude(status=Appointment.Status.CANCELLED).exists():
        raise _Invalid("Appointment gone or cancelled")
    start = _time(raw.get("start")) if kind == ActionType.MOVE else None
    return SchedulingAction(kind, appointment_id=appointment_id, start=start)


def _known(value: object, allowed: Collection[int], what: str) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or value not in allowed:
        raise _Invalid(f"unknown {what} ID")
    return value


def _time(value: object) -> datetime:
    """An ISO 8601 time; one without an offset is São Paulo time, as the prompt gives it."""
    if not isinstance(value, str):
        raise _Invalid("missing time")
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        raise _Invalid("bad time") from None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=PRACTICE_TIMEZONE)


def _iso(value: datetime) -> str:
    return value.astimezone(PRACTICE_TIMEZONE).isoformat(timespec="minutes")
