from unittest.mock import Mock

import pytest
from celery.exceptions import OperationalError
from django.db import DataError

from conversations.ingest import index_dentist_reply
from conversations.models import Conversation, SuggestedReply
from conversations.tasks import generate_suggested_reply
from core import messaging
from core.messaging import MessagingMaybeSent, MessagingSendTimedOut, MessagingUnavailable, SendResult, SendStatus

pytestmark = pytest.mark.django_db
BASE = "/api/conversations/"
Status = SuggestedReply.Status


@pytest.fixture
def suggestion():
    conversation = Conversation.objects.create(remote_jid="5511987654321@s.whatsapp.net", phone="+5511987654321")
    return SuggestedReply.objects.create(conversation=conversation, status=Status.READY, draft_text="Oi")


@pytest.fixture
def gateway(monkeypatch):
    send = Mock(return_value=SendResult(SendStatus.SENT, message_id="wa-1"))
    monkeypatch.setattr(messaging, "send_message", send)
    return send


def test_generate_with_hint_replaces_ready_suggestion(api, client, suggestion):
    url = f"{BASE}{suggestion.conversation_id}/suggestions/generate/"
    assert client.post(url).status_code == 401
    assert api.post(url, {"hint": "linha 1\nlinha 2"}).status_code == 400
    generated = api.post(url, {"hint": "  Sexta, às 14h  "})
    assert generated.status_code == 201
    assert generated.json()["status"] == Status.PENDING
    assert SuggestedReply.objects.get(pk=generated.json()["id"]).steering_hint == "Sexta, às 14h"
    suggestion.refresh_from_db()
    assert suggestion.status == Status.REGENERATED


def test_list_and_mute_show_only_active_suggestion(api, suggestion):
    conversation_id = suggestion.conversation_id
    SuggestedReply.objects.create(conversation_id=conversation_id, status=Status.DISMISSED)
    assert api.get(BASE).json()[0]["active_suggestion"]["id"] == suggestion.id
    assert api.get(f"{BASE}{conversation_id}/").json()["active_suggestion"]["id"] == suggestion.id
    assert api.patch(f"{BASE}{conversation_id}/", {"muted": True}).json()["active_suggestion"] is None
    assert api.patch(f"{BASE}{conversation_id}/", {"muted": False}).json()["active_suggestion"] is None
    suggestion.refresh_from_db()
    assert suggestion.status == Status.SUPERSEDED


@pytest.mark.parametrize(
    ("composer_text", "outcome", "final", "distance"),
    [
        (None, Status.SENT_AS_IS, "Oi", 0.0),
        ("  Oi  ", Status.SENT_AS_IS, "Oi", 0.0),
        ("Olá", Status.EDITED, "Olá", 2 / 3),
    ],
)
def test_send_records_outcome_and_prevents_reuse(api, suggestion, gateway, composer_text, outcome, final, distance):
    prefix = f"{BASE}{suggestion.conversation_id}/"
    direct_url = f"{prefix}suggestions/{suggestion.id}/send/"
    if composer_text is None:
        response = api.post(direct_url, {})
    else:
        response = api.post(f"{prefix}messages/", {"text": composer_text, "suggestion_id": suggestion.id})
    assert response.status_code == 201
    assert gateway.call_args.kwargs["text"] == response.json()["text"] == final
    suggestion.refresh_from_db()
    assert (suggestion.status, suggestion.final_text, suggestion.edit_distance) == (
        outcome,
        final,
        pytest.approx(distance),
    )
    assert api.post(direct_url, {}).status_code == 409
    assert gateway.call_count == 1


def test_dismiss_and_stale_edit_allow_manual_send(api, suggestion, gateway):
    prefix = f"{BASE}{suggestion.conversation_id}/"
    assert api.post(f"{prefix}suggestions/{suggestion.id}/dismiss/", {}).status_code == 204
    suggestion.refresh_from_db()
    assert suggestion.status == Status.DISMISSED
    stale = api.post(f"{prefix}messages/", {"text": "Oi!", "suggestion_id": suggestion.id})
    assert (stale.status_code, stale.json()["code"]) == (409, "stale_suggestion")
    gateway.assert_not_called()
    assert api.post(f"{prefix}messages/", {"text": "Oi!"}).status_code == 201


def test_suggestion_must_belong_to_conversation(api, suggestion, gateway):
    other = Conversation.objects.create(remote_jid="5511987654322@s.whatsapp.net", phone="+5511987654322")
    prefix = f"{BASE}{other.id}/"
    for action in ("send", "dismiss"):
        assert api.post(f"{prefix}suggestions/{suggestion.id}/{action}/", {}).status_code == 404
    assert api.post(f"{prefix}messages/", {"text": "Oi", "suggestion_id": suggestion.id}).status_code == 404
    gateway.assert_not_called()


def test_messaging_failure_preserves_ready_suggestion(api, suggestion, gateway):
    gateway.side_effect = MessagingUnavailable("offline")
    response = api.post(f"{BASE}{suggestion.conversation_id}/suggestions/{suggestion.id}/send/", {})
    assert response.status_code == 503
    suggestion.refresh_from_db()
    assert (suggestion.status, suggestion.final_text, suggestion.edit_distance) == (Status.READY, "", None)


def test_suggestion_stays_closed_when_delivery_may_have_happened(api, suggestion, gateway):
    url = f"{BASE}{suggestion.conversation_id}/suggestions/{suggestion.id}/send/"
    gateway.side_effect = MessagingMaybeSent("timeout")
    assert api.post(url, {}).status_code == 504
    suggestion.refresh_from_db()
    assert suggestion.status == Status.SENT_AS_IS
    gateway.side_effect = None
    gateway.return_value = SendResult(SendStatus.SENT, message_id="x" * 200)  # too long to store locally
    suggestion.status = Status.READY
    suggestion.save()
    with pytest.raises(DataError):
        api.post(url, {})
    suggestion.refresh_from_db()
    assert (suggestion.status, suggestion.final_text) == (Status.SENT_AS_IS, "Oi")
    assert api.post(url, {}).status_code == 409
    assert gateway.call_count == 2


def test_suggestion_stays_closed_when_the_send_read_times_out(api, suggestion, gateway):
    url = f"{BASE}{suggestion.conversation_id}/suggestions/{suggestion.id}/send/"
    gateway.side_effect = MessagingSendTimedOut("read timeout")
    assert api.post(url, {}).status_code == 504
    suggestion.refresh_from_db()
    assert suggestion.status == Status.SENT_AS_IS
    assert api.post(url, {}).status_code == 409
    assert gateway.call_count == 1


def test_failed_send_does_not_revive_a_suggestion_the_conversation_moved_past(api, suggestion, gateway):
    def mute_then_fail(**_: object) -> SendResult:
        Conversation.objects.filter(pk=suggestion.conversation_id).update(muted=True)
        raise MessagingUnavailable("offline")

    gateway.side_effect = mute_then_fail
    assert api.post(f"{BASE}{suggestion.conversation_id}/suggestions/{suggestion.id}/send/", {}).status_code == 503
    suggestion.refresh_from_db()
    assert (suggestion.status, suggestion.final_text) == (Status.SUPERSEDED, "")


@pytest.mark.django_db(transaction=True)
def test_send_succeeds_when_style_index_enqueue_fails(api, suggestion, gateway, monkeypatch):
    enqueue = Mock(side_effect=OperationalError("broker stopped"))
    monkeypatch.setattr(index_dentist_reply, "delay", enqueue)

    response = api.post(f"{BASE}{suggestion.conversation_id}/suggestions/{suggestion.id}/send/", {})

    assert response.status_code == 201
    assert response.json()["text"] == "Oi"
    suggestion.refresh_from_db()
    assert (suggestion.status, suggestion.final_text, suggestion.edit_distance) == (Status.SENT_AS_IS, "Oi", 0.0)
    assert suggestion.conversation.messages.get().text == "Oi"
    gateway.assert_called_once()
    enqueue.assert_called_once()


@pytest.mark.django_db(transaction=True)
def test_generate_returns_unavailable_when_enqueue_fails(api, suggestion, monkeypatch):
    enqueue = Mock(side_effect=OperationalError("broker stopped"))
    monkeypatch.setattr(generate_suggested_reply, "apply_async", enqueue)

    response = api.post(f"{BASE}{suggestion.conversation_id}/suggestions/generate/", {})

    assert response.status_code == 201
    row = SuggestedReply.objects.get(pk=response.json()["id"])
    assert response.json()["status"] == row.status == Status.UNAVAILABLE
    enqueue.assert_called_once()
