"""Carrying out a Draft's scheduling action when the Dentist sends it."""

from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from appointments.models import Appointment
from availability.models import WorkingHours
from conversations.models import Conversation, SuggestedReply
from conversations.scheduling_execute import ActionError, execute_action
from patients.models import Patient
from reminders.models import Reminder, ReminderRule

pytestmark = pytest.mark.django_db

SP = ZoneInfo("America/Sao_Paulo")
MONDAY = date(2027, 1, 4)
PHONE = "+5511987654321"
Outcome = SuggestedReply.ActionOutcome


def at(hour: int) -> datetime:
    return datetime(MONDAY.year, MONDAY.month, MONDAY.day, hour, tzinfo=SP)


def iso(hour: int) -> str:
    return at(hour).isoformat(timespec="minutes")


@pytest.fixture(autouse=True)
def clinic(monkeypatch):
    monkeypatch.setattr(timezone, "now", lambda: datetime(2027, 1, 3, 20, tzinfo=SP))
    WorkingHours.objects.create(weekday=0, start_time="08:00", end_time="12:00")
    WorkingHours.objects.create(weekday=0, start_time="14:00", end_time="18:00")
    ReminderRule.objects.create(lead_minutes=60, message="Olá {nome}, consulta {data} às {hora}.")


@pytest.fixture
def maria():
    return Patient.objects.create(name="Maria Souza", phone=PHONE, sex="F")


@pytest.fixture
def consulta(maria):
    return Appointment.objects.create(patient=maria, start=at(9), duration=60, status="confirmed")


def action(kind: str, **fields) -> dict[str, Any]:
    """An action in the normalized shape `SchedulingAction.to_json()` stores."""
    empty = {"patient_id": None, "new_patient": None, "appointment_id": None, "start": None, "offered_times": []}
    return {"type": kind, **empty, "duration": 30, **fields}


def suggestion(proposed: dict[str, Any] | None, outcome: str = "") -> SuggestedReply:
    conversation, _ = Conversation.objects.get_or_create(remote_jid="5511987654321@s.whatsapp.net", phone=PHONE)
    return SuggestedReply.objects.create(conversation=conversation, action_proposed=proposed, action_outcome=outcome)


def rows() -> list[list[dict[str, Any]]]:
    return [list(m.objects.order_by("pk").values()) for m in (Patient, Appointment, SuggestedReply)]


def assert_refused(reply: SuggestedReply, final: dict[str, Any] | None, error: str | None = None) -> None:
    """Sending `final` raises `ActionError` and writes nothing."""
    before = rows()
    with pytest.raises(ActionError, match=error):
        execute_action(reply, final)
    assert rows() == before


class TestBook:
    @pytest.mark.parametrize("start", [iso(15), "2027-01-04T18:00Z"], ids=["as proposed", "same time in another form"])
    def test_accepted_books_a_pending_appointment(self, maria, start):
        proposed = action("book", patient_id=maria.pk, start=iso(15))
        reply = suggestion(proposed)

        appointment = execute_action(reply, {**proposed, "start": start})

        assert appointment is not None
        assert (appointment.patient, appointment.start, appointment.duration) == (maria, at(15), 30)
        assert appointment.status == Appointment.Status.PENDING
        assert appointment.reminders.get().due_at == at(14)
        reply.refresh_from_db()
        assert (reply.action_outcome, reply.action_appointment, reply.action_final) == (
            Outcome.ACCEPTED,
            appointment,
            proposed,
        )

    def test_edited_time_duration_and_patient(self, maria):
        ana = Patient.objects.create(name="Ana Souza", phone=PHONE, sex="F")
        reply = suggestion(action("book", patient_id=maria.pk, start=iso(15)))
        final = action("book", patient_id=ana.pk, start=iso(16), duration=60)

        appointment = execute_action(reply, final)

        assert appointment is not None
        assert (appointment.patient, appointment.start, appointment.duration) == (ana, at(16), 60)
        reply.refresh_from_db()
        assert (reply.action_outcome, reply.action_final) == (Outcome.EDITED, final)

    def test_new_patient_gets_name_and_conversation_phone_only(self):
        proposed = action("book", new_patient="João Pereira", start=iso(15))
        appointment = execute_action(suggestion(proposed), proposed)
        assert appointment is not None
        assert list(Patient.objects.values_list("pk", "name", "phone", "sex", "dental_plan", "card_number")) == [
            (appointment.patient_id, "João Pereira", PHONE, "", None, "")
        ]

    def test_takes_the_scheduling_lock(self, maria):
        proposed = action("book", patient_id=maria.pk, start=iso(15))
        with CaptureQueriesContext(connection) as queries:
            execute_action(suggestion(proposed), proposed)
        assert any("pg_advisory_xact_lock" in q["sql"] for q in queries)

    @pytest.mark.parametrize(
        ("fields", "error"),
        [
            ({"new_patient": "J" * 101}, "nome do paciente é longo demais"),
            ({}, "Escolha o paciente"),
            ({"new_patient": "João", "start": iso(9)}, "Conflita com a consulta de Maria Souza às 09:00"),
        ],
        ids=["name too long", "no patient picked", "clash"],
    )
    def test_refused_writes_nothing(self, consulta, fields, error):
        proposed = action("book", **{"start": iso(15), **fields})
        assert_refused(suggestion(proposed), proposed, error)

    def test_blocked_at_draft_time_can_be_sent_with_a_free_time(self, maria, consulta):
        reply = suggestion(action("book", patient_id=maria.pk, start=iso(9)), Outcome.BLOCKED)
        appointment = execute_action(reply, action("book", patient_id=maria.pk, start=iso(15)))
        assert appointment is not None
        assert appointment.start == at(15)
        assert reply.action_outcome == Outcome.EDITED

    @pytest.mark.parametrize(
        "final",
        [
            action("move", appointment_id=1, start="2027-01-04T15:00"),  # type changed
            action("book", patient_id=999_999, start="2027-01-04T15:00"),  # no such Patient
            {"type": "book"},
        ],
    )
    def test_invalid_final_values_write_nothing(self, maria, final):
        assert_refused(suggestion(action("book", patient_id=maria.pk, start=iso(15))), final, "inválida")


class TestMove:
    def test_moves_sets_pending_and_replans_reminders(self, consulta):
        Reminder.objects.create(appointment=consulta, rule=ReminderRule.objects.get(), due_at=at(8))
        proposed = action("move", appointment_id=consulta.pk, start=iso(15), duration=60)
        reply = suggestion(proposed)

        appointment = execute_action(reply, {**proposed, "duration": None})  # null keeps its duration

        consulta.refresh_from_db()
        assert appointment == consulta
        assert (consulta.start, consulta.duration, consulta.status) == (at(15), 60, Appointment.Status.PENDING)
        assert consulta.reminders.get().due_at == at(14)
        reply.refresh_from_db()
        assert (reply.action_outcome, reply.action_appointment) == (Outcome.ACCEPTED, consulta)

    def test_overlapping_its_own_time_is_fine(self, consulta):
        proposed = action("move", appointment_id=consulta.pk, start="2027-01-04T09:30", duration=60)
        execute_action(suggestion(proposed), proposed)
        consulta.refresh_from_db()
        assert consulta.start == at(9) + timedelta(minutes=30)

    def test_another_appointment_is_refused(self, maria, consulta):
        other = Appointment.objects.create(patient=maria, start=at(16))
        reply = suggestion(action("move", appointment_id=consulta.pk, start=iso(15), duration=60))

        assert_refused(reply, action("move", appointment_id=other.pk, start=iso(15), duration=60))

    @pytest.mark.parametrize(
        ("change", "error"),
        [
            (lambda c: Appointment.objects.create(patient=c.patient, start=at(15)), "Conflita"),
            (
                lambda c: Appointment.objects.filter(pk=c.pk).update(status=Appointment.Status.CANCELLED),
                "Essa consulta foi cancelada ou não existe mais",
            ),
            (
                lambda c: Appointment.objects.filter(pk=c.pk).update(
                    patient=Patient.objects.create(name="Ana Lima", phone="+5511900000000", sex="F")
                ),
                "Essa consulta não é mais deste paciente",
            ),
        ],
        ids=["clash", "cancelled since the Draft", "given to another patient since the Draft"],
    )
    def test_refused_writes_nothing(self, consulta, change, error):
        proposed = action("move", appointment_id=consulta.pk, start=iso(15), duration=60)
        reply = suggestion(proposed)
        change(consulta)
        assert_refused(reply, proposed, error)


class TestCancel:
    def test_cancels_without_deleting_and_cancels_reminders(self, consulta):
        Reminder.objects.create(appointment=consulta, rule=ReminderRule.objects.get(), due_at=at(8))
        proposed = action("cancel", appointment_id=consulta.pk, duration=60)
        reply = suggestion(proposed)

        execute_action(reply, proposed)

        consulta.refresh_from_db()
        assert consulta.status == Appointment.Status.CANCELLED
        assert consulta.reminders.get().status == Reminder.Status.CANCELLED
        reply.refresh_from_db()
        assert (reply.action_outcome, reply.action_appointment) == (Outcome.ACCEPTED, consulta)


class TestOfferTimes:
    def test_records_the_outcome_and_books_nothing(self):
        proposed = action("offer_times", offered_times=[iso(15), iso(16)])
        final = {**proposed, "offered_times": [iso(17)]}
        accepted, edited = suggestion(proposed), suggestion(proposed)

        assert (execute_action(accepted, proposed), execute_action(edited, final)) == (None, None)

        assert not Appointment.objects.exists()
        accepted.refresh_from_db()
        edited.refresh_from_db()
        assert (accepted.action_outcome, accepted.action_appointment) == (Outcome.ACCEPTED, None)
        assert (edited.action_outcome, edited.action_final) == (Outcome.EDITED, final)

    @pytest.mark.parametrize(
        ("times", "stored", "flagged"),
        [([iso(9), iso(16)], False, True), ([iso(15)], False, False), ([iso(15)], True, False)],
        ids=["taken", "free", "free now: generation-time flag cleared"],
    )
    def test_a_taken_time_is_sent_but_flagged(self, consulta, times, stored, flagged):
        proposed = action("offer_times", offered_times=times)
        reply = suggestion(proposed)
        SuggestedReply.objects.filter(pk=reply.pk).update(action_times_unverified=stored)
        assert execute_action(reply, proposed) is None
        reply.refresh_from_db()
        assert (reply.action_outcome, reply.action_times_unverified) == (Outcome.ACCEPTED, flagged)


class TestRetry:
    """A reply already carried out is not carried out again."""

    @pytest.fixture
    def done(self, maria, consulta):
        return {
            "book": action("book", patient_id=maria.pk, start=iso(15)),
            "book 60": action("book", patient_id=maria.pk, start=iso(15), duration=60),
            "move": action("move", appointment_id=consulta.pk, start=iso(16), duration=60),
            "offer_times": action("offer_times", offered_times=[iso(15)]),
        }

    @pytest.mark.parametrize(
        ("kind", "retry"),
        [
            pytest.param("book", lambda a: {**a, "start": "2027-01-04T18:00Z"}, id="same time in another form"),
            pytest.param("book", lambda a: {**a, "new_patient": "Maria", "duration": None}, id="book unused fields"),
            pytest.param("move", lambda a: {**a, "patient_id": 1, "offered_times": [iso(17)]}, id="move unused fields"),
        ],
    )
    def test_same_values_return_the_appointment_again(self, done, kind, retry):
        reply = suggestion(done[kind])
        first = execute_action(reply, done[kind])
        before = rows()

        assert execute_action(SuggestedReply.objects.get(pk=reply.pk), retry(done[kind])) == first
        assert rows() == before

    @pytest.mark.parametrize(
        ("kind", "retry", "error"),
        [
            ("book", lambda a: {**a, "start": iso(16)}, "de Maria Souza em 04/01 às 15:00. Para mudar, use a Agenda"),
            ("book", lambda a: None, None),
            ("book 60", lambda a: {**a, "duration": None}, "Para mudar"),  # null parses as the default 30
            ("book", lambda a: {**a, "patient_id": float(a["patient_id"])}, None),
            ("move", lambda a: {**a, "appointment_id": float(a["appointment_id"])}, None),
            ("offer_times", lambda a: {**a, "offered_times": 5}, "outra ação"),
        ],
    )
    def test_other_values_are_refused(self, done, kind, retry, error):
        reply = suggestion(done[kind])
        execute_action(reply, done[kind])
        assert_refused(reply, retry(done[kind]), error)

    def test_an_action_after_removing_it_is_refused(self, done):
        reply = suggestion(done["book"])
        execute_action(reply, None)

        assert_refused(reply, done["book"], "outra ação")
        assert execute_action(reply, None) is None


class TestRemoved:
    @pytest.mark.parametrize(
        ("proposed", "outcome"),
        [(action("book", patient_id=1, start="2027-01-04T15:00"), Outcome.REMOVED), (None, "")],
        ids=["removed: writes only the outcome", "none proposed and none sent: records nothing"],
    )
    def test_sent_without_an_action(self, proposed, outcome):
        reply = suggestion(proposed)
        assert execute_action(reply, None) is None
        assert not Appointment.objects.exists()
        reply.refresh_from_db()
        assert (reply.action_outcome, reply.action_final, reply.action_appointment) == (outcome, None, None)
