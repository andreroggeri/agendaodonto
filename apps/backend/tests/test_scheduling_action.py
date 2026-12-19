"""Parsing and checking the optional scheduling action the model returns with a Draft."""

from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone

from appointments.models import Appointment
from availability.models import TimeOff, WorkingHours
from conversations.models import Conversation, SuggestedReply
from conversations.scheduling_action import SCHEDULING_SCHEMA, ActionType, SchedulingAction, check_action
from patients.models import Patient

pytestmark = pytest.mark.django_db

SP = ZoneInfo("America/Sao_Paulo")
MONDAY = date(2027, 1, 4)


def at(hour: int, minute: int = 0) -> datetime:
    return datetime(MONDAY.year, MONDAY.month, MONDAY.day, hour, minute, tzinfo=SP)


@pytest.fixture(autouse=True)
def clinic(monkeypatch):
    monkeypatch.setattr(timezone, "now", lambda: datetime(2027, 1, 3, 20, tzinfo=SP))
    WorkingHours.objects.create(weekday=0, start_time="08:00", end_time="12:00")
    WorkingHours.objects.create(weekday=0, start_time="14:00", end_time="18:00")


@pytest.fixture
def maria():
    return Patient.objects.create(name="Maria Souza", phone="+5511987654321", sex="F")


@pytest.fixture
def consulta(maria):
    return Appointment.objects.create(patient=maria, start=at(9), duration=60)


def raw(kind: str, **fields):
    empty = {"patient_id": None, "new_patient": None, "appointment_id": None, "start": None, "offered_times": []}
    empty["duration"] = None
    return {"type": kind, **empty, **fields}


def check(value, patients=(), appointments=()):
    return check_action(value, patient_ids=set(patients), appointment_ids=set(appointments))


class TestParse:
    def test_no_action(self):
        assert check(None).action is None
        assert check(None).invalid_reason == ""

    def test_book_known_patient(self, maria):
        result = check(raw("book", patient_id=maria.pk, start="2027-01-04T15:00"), patients=[maria.pk])

        assert result.action == SchedulingAction(ActionType.BOOK, patient_id=maria.pk, start=at(15))
        assert not result.blocked
        assert result.action.to_json()["start"] == "2027-01-04T15:00-03:00"

    def test_book_new_patient_with_utc_time(self):
        result = check(raw("book", new_patient=" João Pereira ", start="2027-01-04T18:00Z"))

        assert result.action == SchedulingAction(ActionType.BOOK, new_patient="João Pereira", start=at(15))
        assert not result.action.needs_patient

    def test_book_without_a_patient_is_kept_for_the_dentist_to_pick(self, maria):
        result = check(raw("book", new_patient="  ", start="2027-01-04T15:00"), patients=[maria.pk])

        assert result.action == SchedulingAction(ActionType.BOOK, start=at(15))
        assert result.action.needs_patient
        assert result.action.to_json()["patient_id"] is None
        assert result.action.to_json()["new_patient"] is None

    @pytest.mark.parametrize(
        "value",
        [
            "agendar",
            raw("reschedule", start="2027-01-04T15:00"),
            raw("book", patient_id=999, start="2027-01-04T15:00"),
            raw("book", patient_id="1", start="2027-01-04T15:00"),
            raw("book", patient_id=True, start="2027-01-04T15:00"),
            raw("book", new_patient="João", start="amanhã às 15h"),
            raw("book", new_patient="João"),
            raw("cancel", appointment_id=999),
            raw("move", appointment_id=None, start="2027-01-04T15:00"),
            raw("offer_times", offered_times=[]),
            raw("offer_times", offered_times=["2027-01-04T15:00", "quinta à tarde"]),
            raw("book", new_patient="João", start="9999-12-31T23:59:00-03:00"),
            raw("book", new_patient="João", start="0001-01-01T00:00+14:00"),
            raw("offer_times", offered_times=["9999-12-31T23:30"]),
        ],
    )
    def test_malformed_or_unknown_ids_are_dropped(self, value, maria):
        result = check(value, patients=[maria.pk])

        assert result.action is None
        assert result.invalid_reason

    def test_far_future_move_is_dropped(self, consulta):
        result = check(raw("move", appointment_id=consulta.pk, start="9999-12-31T23:59"), appointments=[consulta.pk])

        assert result.invalid_reason == "time out of range"

    @pytest.mark.parametrize("start", ["2027-01-04T15:00:59.5", "2027-01-04T15:00:59.5-02:59:30"])
    def test_times_are_kept_to_the_minute(self, start):
        result = check(raw("book", new_patient="João", start=start))

        assert result.action is not None
        assert result.action.start == at(15)
        assert result.action.to_json()["start"] == "2027-01-04T15:00-03:00"

    def test_cancelled_appointment_is_dropped(self, consulta):
        consulta.status = Appointment.Status.CANCELLED
        consulta.save()

        assert check(raw("cancel", appointment_id=consulta.pk), appointments=[consulta.pk]).action is None

    def test_cancel(self, consulta):
        result = check(raw("cancel", appointment_id=consulta.pk), appointments=[consulta.pk])

        assert result.action == SchedulingAction(ActionType.CANCEL, 60, appointment_id=consulta.pk)
        assert not result.blocked


class TestSlotCheck:
    def test_book_over_appointment_is_kept_but_blocked(self, consulta):
        result = check(raw("book", new_patient="João Pereira", start="2027-01-04T09:30"))

        assert result.action is not None
        assert result.blocked_reason == "Conflita com a consulta de Maria Souza às 09:00."

    def test_book_uses_default_duration(self):
        assert check(raw("book", new_patient="João", start="2027-01-04T11:30")).blocked_reason == ""
        assert check(raw("book", new_patient="João", start="2027-01-04T11:31")).blocked_reason == (
            "Fora do horário de atendimento."
        )

    @pytest.mark.parametrize(("duration", "used"), [(60, 60), (4, 30), (481, 30), ("60", 30), (True, 30)])
    def test_book_takes_a_sane_duration(self, duration, used):
        result = check(raw("book", new_patient="João", start="2027-01-04T11:30", duration=duration))

        assert result.action is not None
        assert result.action.duration == used
        assert result.blocked == (used == 60)

    def test_move_takes_an_edited_duration(self, consulta):
        value = raw("move", appointment_id=consulta.pk, start="2027-01-04T11:30", duration=30)

        result = check(value, appointments=[consulta.pk])

        assert result.action is not None
        assert result.action.duration == 30
        assert not result.blocked

    def test_offered_times_use_the_duration(self):
        result = check(raw("offer_times", offered_times=["2027-01-04T11:00"], duration=90))

        assert result.failed_offered_times == (at(11),)

    def test_book_on_time_off(self):
        TimeOff.objects.create(start_date=MONDAY, end_date=MONDAY, label="Congresso")

        result = check(raw("book", new_patient="João", start="2027-01-04T15:00"))

        assert result.blocked_reason == "Ausência: Congresso."

    def test_book_in_the_past(self):
        result = check(raw("book", new_patient="João", start="2027-01-03T10:00"))

        assert result.blocked_reason == "Esse horário já passou."

    def test_move_ignores_itself_and_keeps_its_duration(self, consulta):
        ids = [consulta.pk]
        ok = check(raw("move", appointment_id=consulta.pk, start="2027-01-04T09:30"), appointments=ids)
        too_long = check(raw("move", appointment_id=consulta.pk, start="2027-01-04T11:30"), appointments=ids)

        assert ok.action == SchedulingAction(ActionType.MOVE, 60, appointment_id=consulta.pk, start=at(9, 30))
        assert ok.action.to_json()["duration"] == 60
        assert not ok.blocked
        assert too_long.blocked_reason == "Fora do horário de atendimento."

    def test_offered_times_that_are_not_free_are_listed(self, consulta):
        times = ["2027-01-04T08:00", "2027-01-04T09:30", "2027-01-04T12:30", "2027-01-04T15:00"]

        result = check(raw("offer_times", offered_times=times))

        assert result.action is not None
        assert result.failed_offered_times == (at(9, 30), at(12, 30))
        assert not result.blocked


def test_schema_fragment_allows_null_and_lists_every_key():
    no_action, action = SCHEDULING_SCHEMA["anyOf"]

    assert no_action == {"type": "null"}
    assert set(action["required"]) == set(action["properties"])
    assert action["properties"]["type"]["enum"] == ["book", "move", "cancel", "offer_times"]


def test_suggested_reply_stores_the_action(consulta):
    conversation = Conversation.objects.create(remote_jid="5511987654321@s.whatsapp.net", phone="+5511987654321")
    action = check(raw("cancel", appointment_id=consulta.pk), appointments=[consulta.pk]).action
    assert action is not None

    reply = SuggestedReply.objects.create(
        conversation=conversation,
        action_proposed=action.to_json(),
        action_final=action.to_json(),
        action_outcome=SuggestedReply.ActionOutcome.ACCEPTED,
        action_appointment=consulta,
    )
    consulta.delete()
    reply.refresh_from_db()

    assert reply.action_final == action.to_json()
    assert reply.action_appointment is None
