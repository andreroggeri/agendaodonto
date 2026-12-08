import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock

import openai
import pytest

from ai.client import AIError, AIPriority
from conversations import suggestions
from conversations.models import ChatMessage, Conversation

pytestmark = pytest.mark.django_db
T0 = datetime(2026, 12, 7, 12, 0, tzinfo=UTC)
DRAFT_JSON = json.dumps(
    {"action": "draft", "category": "other", "confidence": 0.9, "reason": "", "reply": "Por nada, até breve!"}
)


@pytest.fixture
def ai_configured(settings):
    settings.AI_BASE_URL, settings.AI_API_KEY = "http://ai.internal/v1", "test-ai-key"
    settings.AI_MODEL, settings.AI_MODEL_EMBEDDINGS = "chat-model", "embed-model"


def _patch_sdk(monkeypatch: pytest.MonkeyPatch, embed: MagicMock) -> MagicMock:
    choice = SimpleNamespace(message=SimpleNamespace(content=DRAFT_JSON))
    chat = MagicMock(return_value=SimpleNamespace(choices=[choice], model="chat-model", usage=None))
    sdk_client = MagicMock(embeddings=SimpleNamespace(create=embed))
    sdk_client.chat.completions.create = chat
    sdk_client.__enter__.return_value = sdk_client
    monkeypatch.setattr(openai, "OpenAI", MagicMock(return_value=sdk_client))
    return chat


def _thread() -> Conversation:
    conv = Conversation.objects.create(remote_jid="5511999999999@s.whatsapp.net", phone="+5511999999999")
    for i, (ext_id, from_me, text, kind) in enumerate(
        [
            ("P1", False, "Vocês aceitam Pix?", "conversation"),
            ("D1", True, "", "imageMessage"),  # uncaptioned photo of the price list
            ("P2", False, "Obrigada", "conversation"),
        ]
    ):
        ChatMessage.objects.create(
            conversation=conv,
            external_id=ext_id,
            from_me=from_me,
            type=kind,
            text=text,
            timestamp=T0 + timedelta(minutes=i),
        )
    return conv


def test_uncaptioned_reply_ends_patient_turn_for_style_retrieval(ai_configured, monkeypatch):
    embed = MagicMock(return_value=SimpleNamespace(data=[SimpleNamespace(embedding=[0.1, 0.2])], model="e", usage=None))
    _patch_sdk(monkeypatch, embed)
    suggestions.draft_suggestion(_thread(), priority=AIPriority.HIGH)
    assert embed.call_args.kwargs["input"] == "Obrigada"


def test_draft_continues_without_examples_when_embeddings_are_unavailable(ai_configured, monkeypatch):
    response = MagicMock(status_code=503, request=MagicMock(), headers={})
    embed = MagicMock(side_effect=openai.InternalServerError("down", response=response, body=None))
    chat = _patch_sdk(monkeypatch, embed)
    draft = suggestions.draft_suggestion(_thread(), priority=AIPriority.HIGH)
    assert draft.reply == "Por nada, até breve!"
    prompt = json.loads(chat.call_args.kwargs["messages"][1]["content"])
    assert prompt["exemplos_de_estilo"] == []


@pytest.mark.parametrize("content", ["[" * 100_000, '{"confidence": ' + "9" * 5000 + "}"])
def test_json_decoder_limits_map_to_ai_error(content):
    with pytest.raises(AIError, match="invalid suggested reply"):
        suggestions._parse(content)
