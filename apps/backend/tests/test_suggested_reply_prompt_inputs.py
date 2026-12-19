import json
from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock

import openai
import pytest

from ai.client import AIError, AIPriority
from cards.models import CardRead
from conversations import suggestions
from conversations.models import ChatMessage, Conversation
from dental_plans.models import DentalPlan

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


def test_card_reads_add_a_context_line_without_the_card_number(ai_configured, monkeypatch):
    embed = MagicMock(return_value=SimpleNamespace(data=[SimpleNamespace(embedding=[0.1, 0.2])], model="e", usage=None))
    chat = _patch_sdk(monkeypatch, embed)
    plan = DentalPlan.objects.create(name="Plano Exemplo")
    conv = Conversation.objects.create(remote_jid="5511977777777@s.whatsapp.net", phone="+5511977777777")
    reads = [
        ("PHOTO", "", None),  # not a card: no row, no line
        ("SAVED", "", {"status": "saved", "dental_plan": plan, "beneficiary_name": "Ana Teste"}),
        ("BLURRY", "", {"plan_name": "outra", "beneficiary_name": "", "birth_date": None}),
        ("NO_BIRTH_DATE", "", {"dental_plan": plan, "birth_date": None}),
        ("FAILED", "", {"status": "failed"}),
        ("CARD", "Segue a carteirinha", {"dental_plan": plan}),
    ]
    for i, (ext_id, caption, fields) in enumerate(reads):
        message = ChatMessage.objects.create(
            conversation=conv,
            external_id=ext_id,
            from_me=False,
            type="imageMessage",
            text=caption,
            timestamp=T0 + timedelta(minutes=i),
        )
        if fields is not None:
            defaults = {"beneficiary_name": "Bruno Teste", "birth_date": date(2015, 4, 3), "card_number": "987654321"}
            CardRead.objects.create(message=message, **{**defaults, **fields})

    suggestions.draft_suggestion(conv, priority=AIPriority.HIGH)

    messages = chat.call_args.kwargs["messages"]
    texts = [item["texto"] for item in json.loads(messages[1]["content"])["mensagens_recentes"]]
    assert texts == [
        "[Carteirinha lida: Plano Exemplo · Ana Teste · nasc. 03/04/2015 · salva]",
        "[Carteirinha lida: convênio ilegível · nome ilegível · aguardando revisão]",
        "[Carteirinha lida: Plano Exemplo · Bruno Teste · aguardando revisão]",
        "[Imagem: não foi possível ler]",
        "Segue a carteirinha\n[Carteirinha lida: Plano Exemplo · Bruno Teste · nasc. 03/04/2015 · aguardando revisão]",
    ]
    assert all("987654321" not in message["content"] for message in messages)
    assert embed.call_args.kwargs["input"] == "Segue a carteirinha"
