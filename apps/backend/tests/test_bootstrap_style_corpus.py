from datetime import UTC, datetime, timedelta
from io import StringIO
from types import SimpleNamespace
from unittest.mock import MagicMock

import openai
import pytest
from django.core.management import call_command
from django.core.management.base import CommandError

from ai import client as ai_client
from ai.client import AICompletionResult, AIDisabledError, AIEmbeddingResult, AIError, AIPriority, ModelSlot
from conversations import style_corpus
from conversations.models import ChatMessage, ClinicSettings, Conversation, StyleExample

pytestmark = pytest.mark.django_db
T0, VEC = datetime(2026, 12, 6, 12, 0, tzinfo=UTC), AIEmbeddingResult([0.2, 0.8, 0.0], "embed-test", 5, 10)
DRAFT = AICompletionResult("Tom acolhedor e objetivo, usa 'Bom dia!' e confirma horários.", "chat", 50, 20, 40)


def _conv(jid: str, phone: str, *, muted: bool = False) -> Conversation:
    return Conversation.objects.create(remote_jid=jid, phone=phone, push_name="Paciente Teste", muted=muted)


def _msg(conv: Conversation, ext_id: str, *, from_me: bool, minutes: int, **kw: object) -> ChatMessage:
    ts = T0 + timedelta(minutes=minutes)
    base: dict[str, object] = {"type": "conversation", "source": ChatMessage.Source.HISTORY, "timestamp": ts}
    return ChatMessage.objects.create(conversation=conv, external_id=ext_id, from_me=from_me, **{**base, **kw})


def _seed_sample_chats() -> tuple[Conversation, Conversation]:
    active = _conv("5511999990001@s.whatsapp.net", "+5511999990001")
    muted = _conv("5511999990002@s.whatsapp.net", "+5511999990002", muted=True)
    _msg(active, "P1", from_me=False, minutes=0, text="Oi doutora, qual o valor da limpeza?")
    _msg(active, "REM1", from_me=True, minutes=1, is_reminder=True, text="Lembrete: consulta amanhã.")
    _msg(active, "D1", from_me=True, minutes=2, text="Bom dia! A limpeza fica R$ 250 e aceitamos Pix.")
    _msg(active, "P2", from_me=False, minutes=30, text="Tem vaga na quinta de manhã?")
    _msg(active, "D2", from_me=True, minutes=32, text="Tenho às 9h30, pode ser?")
    _msg(muted, "MP1", from_me=False, minutes=0, text="Mensagem silenciada")
    _msg(muted, "MD1", from_me=True, minutes=1, text="Resposta silenciada")
    return active, muted


def test_bootstrap_indexes_unmuted_idempotently_drafts_profile_and_hides_phi(monkeypatch):
    _seed_sample_chats()
    mock_embed = MagicMock(return_value=VEC)
    mock_chat = MagicMock(return_value=DRAFT)
    monkeypatch.setattr(style_corpus, "create_embedding", mock_embed)
    monkeypatch.setattr(ai_client, "chat_completion", mock_chat)

    out1 = StringIO()
    call_command("bootstrap_style_corpus", stdout=out1)
    text1 = out1.getvalue()
    assert "conversations=1 pairs_found=2 indexed=2 skipped=0 failed=0 profile_status=generated" in text1
    for secret in ("valor da limpeza", "R$ 250", "quinta de manhã", "Mensagem silenciada"):
        assert secret not in text1
    assert StyleExample.objects.count() == 2
    assert mock_embed.call_count == 2
    assert mock_chat.call_args.kwargs["slot"] == ModelSlot.REPLIES
    assert mock_chat.call_args.kwargs["priority"] == AIPriority.LOW

    cfg = ClinicSettings.load()
    assert cfg.style_profile == DRAFT.content
    assert cfg.style_profile_edited_by_user is False

    # Re-run skips already-indexed pairs; --skip-profile skips LLM call.
    out2 = StringIO()
    call_command("bootstrap_style_corpus", "--skip-profile", stdout=out2)
    assert "indexed=0 skipped=2 failed=0 profile_status=skipped" in out2.getvalue()
    assert mock_embed.call_count == 2
    assert mock_chat.call_count == 1

    # --reindex with --limit re-embeds up to the cap.
    out3 = StringIO()
    call_command("bootstrap_style_corpus", "--reindex", "--limit", "1", "--skip-profile", stdout=out3)
    assert "indexed=1 skipped=0 failed=0 profile_status=skipped" in out3.getvalue()
    assert mock_embed.call_count == 3


def test_bootstrap_preserves_human_edited_profile_unless_forced(monkeypatch):
    _seed_sample_chats()
    cfg = ClinicSettings.load()
    cfg.style_profile = "Perfil escrito pela dentista."
    cfg.style_profile_edited_by_user = True
    cfg.save()

    monkeypatch.setattr(style_corpus, "create_embedding", MagicMock(return_value=VEC))
    mock_chat = MagicMock(return_value=DRAFT)
    monkeypatch.setattr(ai_client, "chat_completion", mock_chat)

    out1 = StringIO()
    call_command("bootstrap_style_corpus", stdout=out1)
    assert "Preserving human-edited style_profile" in out1.getvalue()
    assert "profile_status=preserved" in out1.getvalue()
    assert mock_chat.call_count == 0
    cfg.refresh_from_db()
    assert (cfg.style_profile, cfg.style_profile_edited_by_user) == ("Perfil escrito pela dentista.", True)

    out2 = StringIO()
    call_command("bootstrap_style_corpus", "--force-profile", stdout=out2)
    assert "profile_status=generated" in out2.getvalue()
    assert mock_chat.call_count == 1
    cfg.refresh_from_db()
    assert (cfg.style_profile, cfg.style_profile_edited_by_user) == (DRAFT.content, False)


def test_bootstrap_keeps_profile_edited_while_drafting(monkeypatch):
    _seed_sample_chats()
    monkeypatch.setattr(style_corpus, "create_embedding", MagicMock(return_value=VEC))

    def dentist_edits_during_draft(**_: object) -> AICompletionResult:
        ClinicSettings.objects.filter(pk=1).update(style_profile="Editado agora.", style_profile_edited_by_user=True)
        return DRAFT

    monkeypatch.setattr(ai_client, "chat_completion", dentist_edits_during_draft)
    ClinicSettings.load()
    out = StringIO()
    call_command("bootstrap_style_corpus", stdout=out)
    assert "profile_status=preserved" in out.getvalue()
    cfg = ClinicSettings.load()
    assert (cfg.style_profile, cfg.style_profile_edited_by_user) == ("Editado agora.", True)


def test_bootstrap_replaces_superseded_partial_example(monkeypatch):
    active, _ = _seed_sample_chats()
    StyleExample.objects.create(
        conversation=active,
        source_message_id="D1",
        patient_burst="Oi doutora, qual o valor da limpeza?",
        dentist_reply="Bom dia!",
        timestamp=T0,
    )
    monkeypatch.setattr(style_corpus, "create_embedding", MagicMock(return_value=VEC))
    out = StringIO()
    call_command("bootstrap_style_corpus", "--skip-profile", stdout=out)
    assert "pairs_found=2 indexed=2 skipped=0" in out.getvalue()
    assert StyleExample.objects.count() == 2
    ex = StyleExample.objects.get(source_message_id="D1")
    assert ex.dentist_reply == "Bom dia! A limpeza fica R$ 250 e aceitamos Pix."


def test_bootstrap_handles_ai_disabled_and_partial_errors(monkeypatch):
    _seed_sample_chats()
    monkeypatch.setattr(style_corpus, "create_embedding", MagicMock(side_effect=AIDisabledError("AI is disabled.")))
    with pytest.raises(CommandError, match="AI is disabled"):
        call_command("bootstrap_style_corpus")

    monkeypatch.setattr(style_corpus, "create_embedding", MagicMock(side_effect=[AIError("bad"), VEC]))
    monkeypatch.setattr(ai_client, "chat_completion", MagicMock(side_effect=AIDisabledError("No replies model.")))
    with pytest.raises(CommandError, match="No replies model"):
        call_command("bootstrap_style_corpus")
    assert StyleExample.objects.count() == 1


def test_bootstrap_never_overwrites_newer_live_exchange(settings, monkeypatch):
    settings.AI_BASE_URL, settings.AI_API_KEY, settings.AI_MODEL_EMBEDDINGS = "http://ai.internal/v1", "k", "embed"
    active, _ = _seed_sample_chats()
    newer = "Bom dia! A limpeza fica R$ 250 e aceitamos Pix.\nTambém parcelamos."

    def live_indexing_wins_race(**_: object) -> SimpleNamespace:
        # A later Dentist reply is indexed live while the bootstrap's (older) snapshot is embedding.
        StyleExample.objects.update_or_create(
            conversation=active,
            source_message_id="D1",
            defaults={"patient_burst": "x", "dentist_reply": newer, "timestamp": T0 + timedelta(minutes=5)},
        )
        return SimpleNamespace(data=[SimpleNamespace(embedding=VEC.embedding)], model="embed", usage=None)

    sdk_client = MagicMock(embeddings=SimpleNamespace(create=live_indexing_wins_race))
    sdk_client.__enter__.return_value = sdk_client
    monkeypatch.setattr(openai, "OpenAI", MagicMock(return_value=sdk_client))
    out = StringIO()
    call_command("bootstrap_style_corpus", "--skip-profile", stdout=out)
    assert "indexed=1 skipped=1" in out.getvalue()
    assert StyleExample.objects.get(source_message_id="D1").dentist_reply == newer
