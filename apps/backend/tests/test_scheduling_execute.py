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


class TestBook:
    def test_accepted_books_a_pending_appointment(self, maria):
        proposed = action("book", patient_id=maria.pk, start=iso(15))
        reply = suggestion(proposed)

        appointment = execute_action(reply, proposed)

        assert appointment is not None
        assert (appointment.patient, appointment.start, appointment.duration) == (maria, at(15), 30)
        assert appointment.status == Appointment.Status.PENDING
        assert appointment.reminders.get().due_at == at(14)
        reply.refresh_from_db()
        assert reply.action_outcome == Outcome.ACCEPTED
        assert (reply.action_appointment, reply.action_final) == (appointment, proposed)

    def test_same_values_in_another_form_count_as_accepted(self, maria):
        reply = suggestion(action("book", patient_id=maria.pk, start=iso(15)))

        execute_action(reply, action("book", patient_id=maria.pk, start="2027-01-04T18:00Z"))

        assert reply.action_outcome == Outcome.ACCEPTED

    def test_edited_time_duration_and_patient(self, maria):
        ana = Patient.objects.create(name="Ana Souza", phone=PHONE, sex="F")
        reply = suggestion(action("book", patient_id=maria.pk, start=iso(15)))

        final = action("book", patient_id=ana.pk, start=iso(16), duration=60)

        appointment = execute_action(reply, final)

        assert appointment is not None
        assert (appointment.patient, appointment.start, appointment.duration) == (ana, at(16), 60)
        reply.refresh_from_db()
        assert reply.action_outcome == Outcome.EDITED
        assert reply.action_final == final

    def test_new_patient_gets_name_and_conversation_phone_only(self):
        proposed = action("book", new_patient="João Pereira", start=iso(15))

        appointment = execute_action(suggestion(proposed), proposed)

        joao = Patient.objects.get()
        assert appointment is not None
        assert appointment.patient == joao
        assert (joao.name, joao.phone, joao.sex, joao.dental_plan, joao.card_number) == (
            "João Pereira",
            PHONE,
            "",
            None,
            "",
        )

    def test_too_long_new_patient_name_writes_nothing(self):
        proposed = action("book", new_patient="J" * 101, start=iso(15))

        with pytest.raises(ActionError, match="nome do paciente é longo demais"):
            execute_action(suggestion(proposed), proposed)

        assert not Patient.objects.exists()
        assert not Appointment.objects.exists()

    def test_takes_the_scheduling_lock(self, maria):
        proposed = action("book", patient_id=maria.pk, start=iso(15))

        with CaptureQueriesContext(connection) as queries:
            execute_action(suggestion(proposed), proposed)

        assert any("pg_advisory_xact_lock" in q["sql"] for q in queries)

    def test_no_patient_picked_writes_nothing(self):
        proposed = action("book", start=iso(15))
        reply = suggestion(proposed)

        with pytest.raises(ActionError, match="Escolha o paciente"):
            execute_action(reply, proposed)

        assert not Appointment.objects.exists()
        reply.refresh_from_db()
        assert reply.action_outcome == ""

    def test_clash_at_send_time_writes_nothing(self, consulta):
        proposed = action("book", new_patient="João Pereira", start=iso(9))
        reply = suggestion(proposed)

        with pytest.raises(ActionError, match="Conflita com a consulta de Maria Souza às 09:00"):
            execute_action(reply, proposed)

        assert Patient.objects.count() == 1
        assert Appointment.objects.count() == 1
        reply.refresh_from_db()
        assert (reply.action_outcome, reply.action_final) == ("", None)

    def test_blocked_at_draft_time_can_be_sent_with_a_free_time(self, maria, consulta):
        reply = suggestion(action("book", patient_id=maria.pk, start=iso(9)), Outcome.BLOCKED)

        appointment = execute_action(reply, action("book", patient_id=maria.pk, start=iso(15)))

        assert appointment is not None
        assert appointment.start == at(15)
        assert reply.action_outcome == Outcome.EDITED

    def test_runs_once(self, maria):
        proposed = action("book", patient_id=maria.pk, start=iso(15))
        reply = suggestion(proposed)

        first = execute_action(reply, proposed)
        again = execute_action(SuggestedReply.objects.get(pk=reply.pk), {**proposed, "start": "2027-01-04T18:00Z"})

        assert again == first
        assert Appointment.objects.count() == 1

    def test_retry_with_other_values_is_refused(self, maria):
        proposed = action("book", patient_id=maria.pk, start=iso(15))
        reply = suggestion(proposed)
        execute_action(reply, proposed)

        with pytest.raises(ActionError, match="consulta de Maria Souza em 04/01 às 15:00. Para mudar, use a Agenda"):
            execute_action(reply, action("book", patient_id=maria.pk, start=iso(16)))
        with pytest.raises(ActionError):
            execute_action(reply, None)

        assert Appointment.objects.get().start == at(15)

    def test_retry_ignores_fields_the_type_does_not_use(self, maria, consulta):
        book = action("book", patient_id=maria.pk, start=iso(15))
        move = action("move", appointment_id=consulta.pk, start=iso(16), duration=60)
        booked, moved = suggestion(book), suggestion(move)
        execute_action(booked, {**book, "new_patient": "Maria"})
        execute_action(moved, {**move, "patient_id": maria.pk})

        assert execute_action(booked, {**book, "new_patient": "Maria", "duration": None}) == booked.action_appointment
        assert execute_action(moved, {**move, "patient_id": maria.pk, "offered_times": [iso(17)]}) == consulta

    def test_retry_with_non_integer_ids_is_refused(self, maria, consulta):
        book = action("book", patient_id=maria.pk, start=iso(15))
        move = action("move", appointment_id=consulta.pk, start=iso(16), duration=60)
        booked, moved = suggestion(book), suggestion(move)
        execute_action(booked, book)
        execute_action(moved, move)

        with pytest.raises(ActionError):
            execute_action(booked, {**book, "patient_id": float(maria.pk)})
        with pytest.raises(ActionError):
            execute_action(moved, {**move, "appointment_id": float(consulta.pk)})

    def test_retry_with_an_action_after_removing_it_is_refused(self, maria):
        reply = suggestion(action("book", patient_id=maria.pk, start=iso(15)))
        execute_action(reply, None)

        with pytest.raises(ActionError, match="outra ação"):
            execute_action(reply, action("book", patient_id=maria.pk, start=iso(15)))

        assert execute_action(reply, None) is None
        assert not Appointment.objects.exists()

    @pytest.mark.parametrize(
        "final",
        [
            action("move", appointment_id=1, start="2027-01-04T15:00"),  # type changed
            action("book", patient_id=999_999, start="2027-01-04T15:00"),  # no such Patient
            {"type": "book"},
        ],
    )
    def test_invalid_final_values_write_nothing(self, maria, final):
        reply = suggestion(action("book", patient_id=maria.pk, start=iso(15)))

        with pytest.raises(ActionError, match="inválida"):
            execute_action(reply, final)

        assert not Appointment.objects.exists()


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

        with pytest.raises(ActionError):
            execute_action(reply, action("move", appointment_id=other.pk, start=iso(15), duration=60))

        other.refresh_from_db()
        assert other.start == at(16)

    def test_clash_writes_nothing(self, maria, consulta):
        Appointment.objects.create(patient=maria, start=at(15))
        proposed = action("move", appointment_id=consulta.pk, start=iso(15), duration=60)

        with pytest.raises(ActionError, match="Conflita"):
            execute_action(suggestion(proposed), proposed)

        consulta.refresh_from_db()
        assert (consulta.start, consulta.status) == (at(9), Appointment.Status.CONFIRMED)

    def test_appointment_cancelled_since_the_draft_says_so(self, consulta):
        proposed = action("move", appointment_id=consulta.pk, start=iso(15), duration=60)
        reply = suggestion(proposed)
        Appointment.objects.filter(pk=consulta.pk).update(status=Appointment.Status.CANCELLED)

        with pytest.raises(ActionError, match="Essa consulta foi cancelada ou não existe mais"):
            execute_action(reply, proposed)

        consulta.refresh_from_db()
        assert consulta.start == at(9)

    def test_appointment_given_to_another_patient_since_the_draft_is_refused(self, consulta):
        proposed = action("move", appointment_id=consulta.pk, start=iso(15), duration=60)
        reply = suggestion(proposed)
        ana = Patient.objects.create(name="Ana Lima", phone="+5511900000000", sex="F")
        Appointment.objects.filter(pk=consulta.pk).update(patient=ana)

        with pytest.raises(ActionError, match="Essa consulta não é mais deste paciente"):
            execute_action(reply, proposed)

        consulta.refresh_from_db()
        assert consulta.start == at(9)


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
        accepted, edited = suggestion(proposed), suggestion(proposed)

        assert execute_action(accepted, proposed) is None
        assert execute_action(edited, {**proposed, "offered_times": [iso(17)]}) is None

        assert not Appointment.objects.exists()
        accepted.refresh_from_db()
        edited.refresh_from_db()
        assert (accepted.action_outcome, accepted.action_appointment) == (Outcome.ACCEPTED, None)
        assert edited.action_outcome == Outcome.EDITED
        assert edited.action_final == {**proposed, "offered_times": [iso(17)]}

    def test_a_taken_time_is_sent_but_flagged(self, consulta):
        proposed = action("offer_times", offered_times=[iso(9), iso(16)])
        reply = suggestion(proposed)

        assert execute_action(reply, proposed) is None

        reply.refresh_from_db()
        assert (reply.action_outcome, reply.action_times_unverified) == (Outcome.ACCEPTED, True)

    def test_free_times_are_not_flagged(self):
        proposed = action("offer_times", offered_times=[iso(15)])
        reply = suggestion(proposed)

        execute_action(reply, proposed)

        reply.refresh_from_db()
        assert reply.action_times_unverified is False

    def test_retry_with_offered_times_not_a_list_is_refused(self):
        proposed = action("offer_times", offered_times=[iso(15)])
        reply = suggestion(proposed)
        execute_action(reply, proposed)

        with pytest.raises(ActionError, match="outra ação"):
            execute_action(reply, {**proposed, "offered_times": 5})


class TestRemoved:
    def test_removed_writes_only_the_outcome(self, maria):
        reply = suggestion(action("book", patient_id=maria.pk, start=iso(15)))

        assert execute_action(reply, None) is None

        assert not Appointment.objects.exists()
        reply.refresh_from_db()
        assert (reply.action_outcome, reply.action_final, reply.action_appointment) == (Outcome.REMOVED, None, None)

    def test_no_action_proposed_and_none_sent_records_nothing(self):
        reply = suggestion(None)

        assert execute_action(reply, None) is None

        reply.refresh_from_db()
        assert reply.action_outcome == ""
