import json
from datetime import UTC, datetime

import pytest

from ai.client import AIPriority
from conversations import suggestions
from conversations.models import ChatMessage, Conversation

pytestmark = pytest.mark.django_db


def test_prompt_gives_each_message_its_local_send_time(settings):
    settings.AI_BASE_URL = ""  # AI disabled: style retrieval returns no examples and never calls the network.
    conversation = Conversation.objects.create(remote_jid="5511999999999@s.whatsapp.net", phone="+5511999999999")
    for ext_id, ts, text in [
        ("P1", datetime(2026, 12, 6, 23, 30, tzinfo=UTC), "Qual o horário da consulta de amanhã?"),
        ("P2", datetime(2026, 12, 7, 12, 0, tzinfo=UTC), "Oi?"),
    ]:
        ChatMessage.objects.create(
            conversation=conversation, external_id=ext_id, from_me=False, type="conversation", text=text, timestamp=ts
        )
    _, user = suggestions._build_prompt(conversation, priority=AIPriority.HIGH, steering_hint="")
    assert isinstance(user["content"], str)
    thread = json.loads(user["content"])["mensagens_recentes"]
    assert [(m["enviada_em"], m["texto"]) for m in thread] == [
        ("2026-12-06T20:30-03:00", "Qual o horário da consulta de amanhã?"),
        ("2026-12-07T09:00-03:00", "Oi?"),
    ]
