from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock

import pytest

from ai.client import AIDisabledError, AIEmbeddingResult, AIError, AIUnavailableError
from ai.tasks import AI_TASK_MAX_RETRIES
from config.celery import app as celery_app
from conversations import style_corpus
from conversations import tasks as conv_tasks
from conversations.models import ChatMessage, Conversation, StyleExample
from conversations.services import send_reply
from core import messaging
from core.messaging import SendResult, SendStatus

pytestmark = pytest.mark.django_db
INGEST_URL, T0 = "/internal/messages/ingest/", datetime(2026, 12, 6, 12, 0, tzinfo=UTC)


def _conv(jid: str = "5511999999999@s.whatsapp.net", phone: str = "+5511999999999", *, muted: bool = False):
    return Conversation.objects.create(remote_jid=jid, phone=phone, push_name="Maria Teste", muted=muted)


def _msg(conv: Conversation, ext_id: str, *, from_me: bool, minutes: int = 0, **kw: object) -> ChatMessage:
    ts = T0 + timedelta(minutes=minutes)
    base: dict[str, object] = {"type": "conversation", "source": ChatMessage.Source.LIVE, "timestamp": ts}
    return ChatMessage.objects.create(conversation=conv, external_id=ext_id, from_me=from_me, **{**base, **kw})


def _item(jid: str, ext_id: str, text: str, **kw: object) -> dict[str, object]:
    base: dict[str, object] = {"fromMe": True, "type": "conversation", "source": "live"}
    return {"remoteJid": jid, "externalId": ext_id, "text": text, "timestamp": "2026-12-06T12:10:00Z", **base, **kw}


def test_extract_exchanges_groups_bursts_and_filters_reminders_and_media():
    conv = _conv()
    msgs = [
        _msg(conv, "P1", from_me=False, minutes=0, text="Oi doutora, bom dia!"),
        _msg(conv, "P2", from_me=False, minutes=1, type="audioMessage", transcript="Tem horário amanhã?"),
        _msg(conv, "MEDIA", from_me=False, minutes=2, type="imageMessage"),
        _msg(conv, "REM1", from_me=True, minutes=3, is_reminder=True, text="Lembrete: consulta dia 08/12."),
        _msg(conv, "REM2", from_me=True, minutes=4, text="Olá Maria, passando para lembrar da sua consulta."),
        _msg(conv, "D1", from_me=True, minutes=5, text="Bom dia, Maria!"),
        _msg(conv, "D2", from_me=True, minutes=6, text="Tenho às 9h30, pode ser?"),
        _msg(conv, "P_OLD", from_me=False, minutes=60, text="E sábado vocês abrem?"),
        _msg(conv, "D_LATE", from_me=True, minutes=60 + 25 * 60, text="Oi, voltando na segunda!"),
    ]
    pairs = style_corpus.extract_exchanges(msgs)
    assert len(pairs) == 1
    assert pairs[0].patient_burst == "Oi doutora, bom dia!\nTem horário amanhã?"
    assert pairs[0].dentist_reply == "Bom dia, Maria!\nTenho às 9h30, pode ser?"
    assert (pairs[0].source_message_id, pairs[0].timestamp) == ("D1", T0 + timedelta(minutes=6))


def test_live_exchange_groups_consecutive_replies_under_first_reply_and_matches_extraction():
    conv = _conv()
    _msg(conv, "D0", from_me=True, minutes=0, text="Oi! Qualquer coisa estou aqui.")
    _msg(conv, "P1", from_me=False, minutes=1, text="Tem horário amanhã?")
    d1 = _msg(conv, "D1", from_me=True, minutes=2, text="Bom dia!")
    _msg(conv, "REM", from_me=True, minutes=3, is_reminder=True, text="Lembrete: consulta dia 08/12.")
    d2 = _msg(conv, "D2", from_me=True, minutes=4, text="Tenho às 9h30")
    _msg(conv, "P2", from_me=False, minutes=5, text="Pode ser!")
    late = _msg(conv, "D_LATE", from_me=True, minutes=5 + 25 * 60, text="Confirmado.")

    expected = style_corpus.StylePair("Tem horário amanhã?", "Bom dia!\nTenho às 9h30", "D1", d2.timestamp)
    assert style_corpus.latest_exchange_for_reply(d1) == expected
    assert style_corpus.latest_exchange_for_reply(d2) == expected
    assert style_corpus.latest_exchange_for_reply(late) is None
    assert style_corpus.extract_exchanges(list(conv.messages.all()))[0] == expected


def test_live_auto_index_enqueues_on_send_reply_and_phone_ingest_with_guards(
    client, with_service_token, monkeypatch, django_capture_on_commit_callbacks
):
    assert celery_app.amqp.router.route({}, "conversations.tasks.index_dentist_reply")["queue"].name == "ai"
    queued: list[int] = []
    monkeypatch.setattr(conv_tasks.index_dentist_reply, "delay", queued.append)
    monkeypatch.setattr(messaging, "send_message", lambda **_: SendResult(SendStatus.SENT, message_id="APP_OUT"))

    conv, muted = _conv(), _conv("5511977777777@s.whatsapp.net", "+5511977777777", muted=True)
    batch = [
        _item(conv.remote_jid, "PHONE_OUT", "Combinado!"),
        _item(conv.remote_jid, "HIST_OUT", "Antiga", source="history"),
        _item(conv.remote_jid, "REM_OUT", "Lembrete: amanhã", isReminder=True),
        _item(muted.remote_jid, "MUTED_OUT", "Oi"),
    ]
    with django_capture_on_commit_callbacks(execute=True):
        sent = send_reply(conv, "Perfeito, te espero às 10h!")
        resp = client.post(INGEST_URL, {"messages": batch}, content_type="application/json", headers=with_service_token)
    assert (resp.status_code, queued) == (200, [sent.id, ChatMessage.objects.get(external_id="PHONE_OUT").id])


def test_index_dentist_reply_task_indexes_idempotently_and_guards_history_and_muted(monkeypatch):
    vec = AIEmbeddingResult([0.1, 0.9, 0.0], "embed-test", 5, 10)
    monkeypatch.setattr(style_corpus, "create_embedding", lambda _text, *, priority: vec)
    conv, muted = _conv(), _conv("5511977777777@s.whatsapp.net", "+5511977777777", muted=True)
    _msg(conv, "P1", from_me=False, minutes=0, text="Qual o valor da limpeza?")
    _msg(conv, "P2", from_me=False, minutes=1, type="audioMessage", transcript="E aceitam Pix?")
    reply = _msg(conv, "R1", from_me=True, minutes=5, text="A limpeza fica R$ 250 e aceitamos Pix sim!")
    follow_up = _msg(conv, "R2", from_me=True, minutes=5, text="Quer agendar?")
    hist = _msg(conv, "H1", from_me=True, minutes=-10, text="Histórico", source=ChatMessage.Source.HISTORY)
    muted_reply = _msg(muted, "M1", from_me=True, minutes=5, text="Oi")

    with pytest.raises(ValueError, match="live"):
        conv_tasks.index_dentist_reply.apply(args=(hist.id,)).get()
    assert conv_tasks.index_dentist_reply.apply(args=(muted_reply.id,)).get() == "skipped"
    assert conv_tasks.index_dentist_reply.apply(args=(reply.id,)).get() == "indexed"
    assert conv_tasks.index_dentist_reply.apply(args=(follow_up.id,)).get() == "indexed"
    ex = StyleExample.objects.get(conversation=conv, source_message_id="R1")
    assert (StyleExample.objects.count(), ex.patient_burst) == (1, "Qual o valor da limpeza?\nE aceitam Pix?")
    assert ex.dentist_reply == "A limpeza fica R$ 250 e aceitamos Pix sim!\nQuer agendar?"


def test_retrieve_similar_examples_orders_by_cosine_and_filters_inactive_muted_and_disabled(monkeypatch):
    active_conv, muted_conv = _conv(), _conv("5511966666666@s.whatsapp.net", "+5511966666666", muted=True)

    def add_ex(conv: Conversation, sid: str, vec: list[float], *, active: bool = True) -> StyleExample:
        kw = {"patient_burst": sid, "dentist_reply": "Ok", "source_message_id": sid, "timestamp": T0}
        return StyleExample.objects.create(conversation=conv, embedding=vec, active=active, **kw)

    near, far = add_ex(active_conv, "S1", [1.0, 0.0, 0.0]), add_ex(active_conv, "S2", [0.0, 1.0, 0.0])
    add_ex(active_conv, "S3", [1.0, 0.0, 0.0], active=False)
    add_ex(muted_conv, "S4", [1.0, 0.0, 0.0])

    query_emb = AIEmbeddingResult([0.99, 0.1, 0.0], "embed-test", 4, 8)
    monkeypatch.setattr(style_corpus, "create_embedding", lambda _text, *, priority: query_emb)
    assert [ex.id for ex in style_corpus.retrieve_similar_examples("Remarcar consulta", limit=6)] == [near.id, far.id]

    def fail_disabled(*_a: object, **_kw: object) -> AIEmbeddingResult:
        raise AIDisabledError("off")

    monkeypatch.setattr(style_corpus, "create_embedding", fail_disabled)
    assert style_corpus.retrieve_similar_examples("Oi") == []
    assert style_corpus.retrieve_similar_examples("   ") == []


@pytest.mark.parametrize(
    ("exc", "expected", "calls"),
    [
        (AIDisabledError("off"), None, 1),
        (AIUnavailableError("busy"), None, AI_TASK_MAX_RETRIES + 1),
        (AIError("bad"), "skipped", 1),
    ],
)
def test_index_dentist_reply_error_routing(monkeypatch, exc, expected, calls):
    monkeypatch.setitem(celery_app.conf, "task_always_eager", True)
    conv = _conv()
    _msg(conv, "P1", from_me=False, minutes=0, text="Qual o endereço?")
    reply = _msg(conv, "R1", from_me=True, minutes=2, text="Rua das Flores, 123.")
    mock_embed = MagicMock(side_effect=exc)
    monkeypatch.setattr(style_corpus, "create_embedding", mock_embed)
    assert conv_tasks.index_dentist_reply.apply(args=(reply.id,)).get() == expected
    assert (mock_embed.call_count, StyleExample.objects.count()) == (calls, 0)
