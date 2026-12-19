"""The inbox shows a Draft's scheduling action, and sending the Draft runs it first (#472)."""

from datetime import datetime
from typing import Any
from unittest.mock import Mock
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone

from appointments.models import Appointment
from availability.models import WorkingHours
from conversations.models import Conversation, SuggestedReply
from conversations.scheduling_execute import ActionError, execute_action
from core import messaging
from core.messaging import MessagingUnavailable, SendResult, SendStatus
from patients.models import Patient

pytestmark = pytest.mark.django_db

SP = ZoneInfo("America/Sao_Paulo")
PHONE = "+5511987654321"
BASE = "/api/conversations/"
Status = SuggestedReply.Status
Outcome = SuggestedReply.ActionOutcome
INVALID = {"code": "action_failed", "detail": "Ação de agendamento inválida."}


def iso(hour: int) -> str:
    return datetime(2027, 1, 4, hour, tzinfo=SP).isoformat(timespec="minutes")


def action(kind: str, **fields: Any) -> dict[str, Any]:
    empty = {"patient_id": None, "new_patient": None, "appointment_id": None, "start": None, "offered_times": []}
    return {"type": kind, **empty, "duration": 30, **fields}


@pytest.fixture(autouse=True)
def clinic(monkeypatch, settings):
    settings.AI_SCHEDULING_ENABLED = True
    monkeypatch.setattr(timezone, "now", lambda: datetime(2027, 1, 3, 20, tzinfo=SP))
    WorkingHours.objects.create(weekday=0, start_time="08:00", end_time="18:00")


@pytest.fixture
def gateway(monkeypatch):
    send = Mock(return_value=SendResult(SendStatus.SENT, message_id="wa-1"))
    monkeypatch.setattr(messaging, "send_message", send)
    return send


@pytest.fixture
def maria():
    return Patient.objects.create(name="Maria Souza", phone=PHONE, sex="F")


def draft(proposed: dict[str, Any] | None, **fields: Any) -> SuggestedReply:
    conversation, _ = Conversation.objects.get_or_create(remote_jid="5511987654321@s.whatsapp.net", phone=PHONE)
    fields = {"status": Status.READY, "draft_text": "Agendado!", **fields}
    return SuggestedReply.objects.create(conversation=conversation, action_proposed=proposed, **fields)


def send(api, reply: SuggestedReply, body: dict[str, Any]):
    return api.post(f"{BASE}{reply.conversation_id}/suggestions/{reply.id}/send/", body)


class TestInbox:
    def test_shows_a_move_with_the_appointment_as_it_is_now(self, api, maria):
        consulta = Appointment.objects.create(patient=maria, start=datetime(2027, 1, 4, 9, tzinfo=SP), duration=60)
        proposed = action("move", appointment_id=consulta.pk, start=iso(15), duration=60)
        draft(proposed, action_blocked_reason="Conflita com outra consulta.")

        shown = api.get(BASE).json()[0]["active_suggestion"]["action"]

        assert shown["type"] == "move"
        assert shown["start"] == proposed["start"]
        assert (shown["needs_patient"], shown["times_unverified"], shown["outcome"]) == (False, False, "")
        assert shown["blocked_reason"] == "Conflita com outra consulta."
        assert shown["appointment"]["id"] == consulta.pk
        assert datetime.fromisoformat(shown["appointment"]["start"]) == consulta.start

    def test_a_book_without_patient_needs_one_picked_from_the_conversation_patients(self, api, maria):
        joao = Patient.objects.create(name="João Souza", phone=PHONE, sex="M")
        reply = draft(action("book", start=iso(15)))

        conversation = api.get(f"{BASE}{reply.conversation_id}/").json()

        assert conversation["active_suggestion"]["action"]["needs_patient"] is True
        assert {p["id"] for p in conversation["patients"]} == {maria.pk, joao.pk}

    def test_hidden_and_flag_off_when_ai_scheduling_is_off(self, api, settings, maria):
        assert api.get("/api/me/").json()["ai_scheduling_enabled"] is True
        settings.AI_SCHEDULING_ENABLED = False
        draft(action("book", patient_id=maria.pk, start=iso(15)))

        assert api.get(BASE).json()[0]["active_suggestion"]["action"] is None
        assert api.get("/api/me/").json()["ai_scheduling_enabled"] is False


class TestSend:
    def test_accepted_action_books_then_sends(self, api, maria, gateway):
        proposed = action("book", patient_id=maria.pk, start=iso(15))
        reply = draft(proposed)

        assert send(api, reply, {"action": proposed}).status_code == 201

        reply.refresh_from_db()
        assert reply.action_outcome == Outcome.ACCEPTED
        assert Appointment.objects.get(patient=maria) == reply.action_appointment
        gateway.assert_called_once()

    def test_edited_time_and_text_from_the_composer(self, api, maria, gateway):
        reply = draft(action("book", patient_id=maria.pk, start=iso(15)))
        edited = action("book", patient_id=maria.pk, start=iso(16), duration=45)

        body = {"text": "Agendado às 16h!", "suggestion_id": reply.id, "action": edited}
        assert api.post(f"{BASE}{reply.conversation_id}/messages/", body).status_code == 201

        reply.refresh_from_db()
        assert reply.action_outcome == Outcome.EDITED
        booked = Appointment.objects.get()
        assert reply.action_appointment == booked
        assert (booked.start, booked.duration) == (datetime(2027, 1, 4, 16, tzinfo=SP), 45)

    def test_removed_action_books_nothing(self, api, maria, gateway):
        reply = draft(action("book", patient_id=maria.pk, start=iso(15)))

        assert send(api, reply, {"action": None}).status_code == 201

        reply.refresh_from_db()
        assert reply.action_outcome == Outcome.REMOVED
        assert not Appointment.objects.exists()

    def test_omitted_action_is_refused_so_it_is_never_sent_unseen(self, api, maria, gateway):
        reply = draft(action("book", patient_id=maria.pk, start=iso(15)))

        response = send(api, reply, {})

        assert response.status_code == 400
        assert response.json() == {"code": "action_failed", "detail": "Confirme ou remova a ação de agendamento."}
        gateway.assert_not_called()
        reply.refresh_from_db()
        assert reply.status == Status.READY

    def test_omitted_action_is_fine_without_one_or_with_the_flag_off(self, api, settings, maria, gateway):
        assert send(api, draft(None), {}).status_code == 201
        settings.AI_SCHEDULING_ENABLED = False
        assert send(api, draft(action("book", patient_id=maria.pk, start=iso(15))), {}).status_code == 201
        assert not Appointment.objects.exists()

    def test_an_action_sent_with_the_flag_off_is_refused_and_nothing_is_sent(self, api, settings, maria, gateway):
        proposed = action("book", patient_id=maria.pk, start=iso(15))
        reply = draft(proposed)
        settings.AI_SCHEDULING_ENABLED = False
        off = {
            "code": "action_failed",
            "detail": "O agendamento pela IA está desligado. Envie só o texto ou agende na Agenda.",
        }

        response = send(api, reply, {"action": proposed})
        assert (response.status_code, response.json()) == (400, off)
        body = {"text": "Oi", "suggestion_id": reply.id, "action": proposed}
        response = api.post(f"{BASE}{reply.conversation_id}/messages/", body)
        assert (response.status_code, response.json()) == (400, off)

        gateway.assert_not_called()
        reply.refresh_from_db()
        assert (reply.status, reply.action_outcome) == (Status.READY, "")
        assert not Appointment.objects.exists()
        body = {"text": "Oi", "suggestion_id": reply.id, "action": None}
        assert api.post(f"{BASE}{reply.conversation_id}/messages/", body).status_code == 201

    def test_clash_returns_the_reason_and_sends_nothing(self, api, maria, gateway):
        Appointment.objects.create(patient=maria, start=datetime(2027, 1, 4, 15, tzinfo=SP), duration=60)
        reply = draft(action("book", new_patient="Ana Lima", start=iso(15)))

        response = send(api, reply, {"action": action("book", new_patient="Ana Lima", start=iso(15))})

        assert response.status_code == 400
        assert response.json() == {
            "code": "action_failed",
            "detail": "Conflita com a consulta de Maria Souza às 15:00.",
        }
        gateway.assert_not_called()
        reply.refresh_from_db()
        assert (reply.status, reply.action_outcome) == (Status.READY, "")
        assert Appointment.objects.count() == 1
        assert not Patient.objects.filter(name="Ana Lima").exists()

    @pytest.mark.parametrize("scheduling", [True, False])
    def test_an_invalid_action_is_rejected_whatever_the_flag(self, api, settings, maria, gateway, scheduling):
        proposed = action("book", patient_id=maria.pk, start=iso(15))
        reply = draft(proposed)
        url = f"{BASE}{reply.conversation_id}/messages/"
        settings.AI_SCHEDULING_ENABLED = scheduling
        for response in (
            send(api, reply, {"action": {**proposed, "duration": 600}}),
            send(api, reply, {"action": {**proposed, "patient_id": None, "new_patient": "A" * 101}}),
            api.post(url, {"text": "Oi", "suggestion_id": reply.id, "action": {**proposed, "start": "amanhã"}}),
            api.post(url, {"text": "Oi", "action": proposed}),  # an action without its Draft
        ):
            assert (response.status_code, response.json()) == (400, INVALID)
        gateway.assert_not_called()
        assert (Appointment.objects.count(), Patient.objects.count()) == (0, 1)

    def test_send_failure_keeps_the_booking_and_the_retry_does_not_book_twice(self, api, maria, gateway):
        proposed = action("book", patient_id=maria.pk, start=iso(15))
        reply = draft(proposed)
        gateway.side_effect = MessagingUnavailable("offline")

        response = send(api, reply, {"action": proposed})
        assert response.status_code == 503
        reply.refresh_from_db()
        assert response.json()["appointment"]["id"] == reply.action_appointment_id
        assert (reply.status, reply.action_outcome) == (Status.READY, Outcome.ACCEPTED)
        assert Appointment.objects.count() == 1

        gateway.side_effect = None
        changed = send(api, reply, {"action": {**proposed, "start": iso(16)}})
        assert (changed.status_code, changed.json()["code"]) == (400, "action_failed")
        assert gateway.call_count == 1
        assert send(api, reply, {"action": proposed}).status_code == 201
        assert Appointment.objects.get() == reply.action_appointment


@pytest.mark.parametrize("closed", [Status.SUPERSEDED, Status.REPLIED_ELSEWHERE])
def test_a_superseded_or_answered_draft_drops_its_action(api, maria, gateway, closed):
    proposed = action("book", patient_id=maria.pk, start=iso(15))
    reply = draft(proposed, status=closed)

    assert api.get(BASE).json()[0]["active_suggestion"] is None
    assert send(api, reply, {"action": proposed}).status_code == 409
    with pytest.raises(ActionError):
        execute_action(reply, proposed)
    gateway.assert_not_called()
    assert not Appointment.objects.exists()


class TestRetryAfterSendFailure:
    def test_an_edited_action_and_text_are_shown_and_resent_and_book_once(self, api, maria, gateway):
        reply = draft(action("book", patient_id=maria.pk, start=iso(15)))
        edited = action("book", patient_id=maria.pk, start=iso(16), duration=45)
        gateway.side_effect = MessagingUnavailable("offline")
        body = {"text": "Agendado às 16h!", "suggestion_id": reply.id, "action": edited}
        assert api.post(f"{BASE}{reply.conversation_id}/messages/", body).status_code == 503

        suggestion = api.get(BASE).json()[0]["active_suggestion"]
        shown, booked = suggestion["action"], Appointment.objects.get()
        assert (shown["outcome"], shown["duration"], shown["appointment"]["id"]) == ("edited", 45, booked.pk)
        assert (datetime.fromisoformat(shown["start"]), suggestion["draft_text"]) == (booked.start, "Agendado às 16h!")
        gateway.side_effect = None
        assert send(api, reply, {"action": {key: shown[key] for key in edited}}).status_code == 201
        assert gateway.call_args.kwargs["text"] == "Agendado às 16h!"
        assert Appointment.objects.get() == booked

    def test_a_removed_action_is_hidden_and_the_retry_may_leave_it_out(self, api, maria, gateway):
        reply = draft(action("book", patient_id=maria.pk, start=iso(15)))
        gateway.side_effect = MessagingUnavailable("offline")
        assert send(api, reply, {"action": None}).status_code == 503

        assert api.get(BASE).json()[0]["active_suggestion"]["action"] is None
        gateway.side_effect = None
        assert send(api, reply, {}).status_code == 201
        assert not Appointment.objects.exists()
