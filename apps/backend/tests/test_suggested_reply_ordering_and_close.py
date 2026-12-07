import json
from datetime import UTC, datetime, timedelta

import pytest

from ai.client import AIPriority
from conversations import suggestions, tasks
from conversations.ingest import MessageData, ingest_messages
from conversations.models import ChatMessage, Conversation, SuggestedReply
from conversations.suggestions import ReplyDraft

pytestmark = pytest.mark.django_db
JID = "5511999999999@s.whatsapp.net"
T0 = datetime(2026, 12, 6, 12, tzinfo=UTC)
Status = SuggestedReply.Status
DRAFT = ReplyDraft("draft", "appointment", 0.9, "", "Olá! Sua consulta está confirmada.", "test-model", 15, 20, 18)


def _incoming(text: str) -> MessageData:
    return MessageData("E1", False, "conversation", text, T0, ChatMessage.Source.LIVE, False, JID)


def test_live_message_that_gains_text_gets_one_suggestion():
    ingest_messages([_incoming("")])
    assert not SuggestedReply.objects.exists()
    ingest_messages([_incoming("Tem horário amanhã?")])
    ingest_messages([_incoming("Tem horário amanhã?")])
    suggestion = SuggestedReply.objects.get(trigger_message__external_id="E1")
    assert suggestion.status == Status.PENDING


def test_prompt_and_trigger_use_receipt_order_within_a_second():
    conv = Conversation.objects.create(remote_jid=JID, phone="+5511999999999")
    base = {"conversation": conv, "type": "conversation", "source": ChatMessage.Source.LIVE}
    ChatMessage.objects.create(
        external_id="OUT", from_me=True, text="Bom dia!", timestamp=T0 + timedelta(0, 0, 800000), **base
    )
    patient = ChatMessage.objects.create(external_id="IN", from_me=False, text="Tem vaga?", timestamp=T0, **base)
    assert tasks.is_latest_live_message(conv, patient)
    _, user = suggestions._build_prompt(conv, priority=AIPriority.LOW, steering_hint="")
    assert isinstance(user["content"], str)
    assert [m["texto"] for m in json.loads(user["content"])["mensagens_recentes"]] == ["Bom dia!", "Tem vaga?"]


@pytest.mark.parametrize(
    ("muted", "draft", "start", "expected"),
    [
        (False, DRAFT, Status.PENDING, Status.READY),
        (True, DRAFT, Status.PENDING, Status.SUPERSEDED),
        (False, None, Status.PENDING, Status.SUPERSEDED),  # muted at load, unmuted before closing
        (False, DRAFT, Status.SUPERSEDED, Status.SUPERSEDED),  # a newer message won the race
    ],
)
def test_close_attempt_publishes_only_a_pending_attempt_on_an_unmuted_conversation(muted, draft, start, expected):
    conv = Conversation.objects.create(remote_jid=JID, muted=muted)
    suggestion = SuggestedReply.objects.create(conversation=conv, status=start)
    tasks._close_attempt(suggestion, draft)
    suggestion.refresh_from_db()
    assert suggestion.status == expected
