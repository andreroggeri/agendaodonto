from datetime import UTC, datetime
from unittest.mock import MagicMock

import pytest

from conversations.models import IMAGE_MESSAGE_TYPE, ChatMessage, Conversation, normalize_phone
from conversations.services import ReplyError, ReplyNoWhatsAppError, send_reply
from core import messaging
from core.messaging import SendResult, SendStatus
from patients.models import Patient

pytestmark = pytest.mark.django_db

INGEST_URL = "/internal/messages/ingest/"
JID_MARIA = "5511999999999@s.whatsapp.net"
PHONE_MARIA = "+5511999999999"
BASE_MSG: dict[str, object] = {
    "remoteJid": JID_MARIA,
    "phone": PHONE_MARIA,
    "externalId": "MSG_1",
    "fromMe": False,
    "pushName": "Maria Teste",
    "type": "conversation",
    "text": "Olá, quero confirmar minha consulta.",
    "timestamp": "2026-12-06T12:00:00.000Z",
    "source": "live",
    "isReminder": False,
}


def msg(**overrides: object) -> dict[str, object]:
    return {**BASE_MSG, **overrides}


def ingest(client, headers, messages):
    return client.post(INGEST_URL, {"messages": messages}, content_type="application/json", headers=headers)


def test_ingest_auth_requires_service_token(client, as_dentist, with_service_token):
    for headers in ({}, {"Authorization": "Bearer wrong"}, as_dentist):
        assert ingest(client, headers, [msg()]).status_code == 401
    assert not Conversation.objects.exists()

    response = ingest(client, with_service_token, [msg()])
    assert (response.status_code, response.json()) == (200, {"received": 1, "created": 1})


def test_live_ingest_idempotency_and_enrichment(client, with_service_token):
    first = msg(phone="", type="", text="", isReminder=False)
    retry = msg(phone="55 11 99999-9999", type="conversation", text="Oi!", isReminder=True)
    assert ingest(client, with_service_token, [first]).json() == {"received": 1, "created": 1}
    assert ingest(client, with_service_token, [retry]).json() == {"received": 1, "created": 0}

    conv = Conversation.objects.get(remote_jid=JID_MARIA)
    saved = ChatMessage.objects.get(conversation=conv)
    assert (conv.phone, conv.push_name, conv.awaiting_reply) == (PHONE_MARIA, "Maria Teste", True)
    assert (saved.external_id, saved.type, saved.text, saved.is_reminder) == ("MSG_1", "conversation", "Oi!", True)


def test_history_batch_idempotent_and_never_sets_awaiting_reply(client, with_service_token):
    other = {"remoteJid": "5511988888888@s.whatsapp.net", "phone": "+5511988888888", "pushName": "João Teste"}
    batch = [
        msg(externalId="H2", timestamp="2026-12-05T15:00:00Z", source="history", text="Segunda"),
        msg(externalId="H1", timestamp="2026-12-05T10:00:00Z", source="history", text="Primeira"),
        msg(**other, externalId="H3", timestamp="2026-12-05T11:00:00Z", source="history"),
    ]
    assert ingest(client, with_service_token, batch).json() == {"received": 3, "created": 3}
    assert ingest(client, with_service_token, batch).json() == {"received": 3, "created": 0}
    assert ingest(client, with_service_token, []).json() == {"received": 0, "created": 0}

    maria = Conversation.objects.get(remote_jid=JID_MARIA)
    assert maria.awaiting_reply is False
    assert maria.last_message_at == datetime(2026, 12, 5, 15, 0, tzinfo=UTC)
    assert maria.messages.count() == 2


def test_awaiting_reply_transitions(client, with_service_token):
    ingest(client, with_service_token, [msg(externalId="M1", timestamp="2026-12-06T12:00:00Z")])
    conv = Conversation.objects.get(remote_jid=JID_MARIA)
    assert conv.awaiting_reply is True

    # Reminder and older history keep awaiting_reply True and preserve newer Patient push_name
    rem = msg(externalId="M2", fromMe=True, isReminder=True, pushName="Dra.", timestamp="2026-12-06T12:05:00Z")
    hist = msg(externalId="H0", fromMe=True, source="history", timestamp="2026-12-01T09:00:00Z")
    old = msg(externalId="H_OLD", pushName="Nome Antigo", source="history", timestamp="2026-12-01T08:00:00Z")
    ingest(client, with_service_token, [rem, hist, old])
    conv.refresh_from_db()
    assert (conv.awaiting_reply, conv.push_name) == (True, "Maria Teste")

    # Live outgoing non-Reminder clears awaiting_reply; stale incoming duplicate does not re-open it
    reply = msg(externalId="M3", fromMe=True, isReminder=False, timestamp="2026-12-06T12:10:00Z")
    ingest(client, with_service_token, [reply])
    ingest(client, with_service_token, [msg(externalId="M1", timestamp="2026-12-06T12:00:00Z")])
    conv.refresh_from_db()
    assert conv.awaiting_reply is False

    # Muted conversation never sets awaiting_reply
    muted = Conversation.objects.create(remote_jid="5511977777777@s.whatsapp.net", phone="+5511977777777", muted=True)
    ingest(client, with_service_token, [msg(remoteJid=muted.remote_jid, phone=muted.phone, externalId="M_MUTED")])
    muted.refresh_from_db()
    assert muted.awaiting_reply is False


def test_live_delivery_of_message_stored_from_history_sets_awaiting_reply_once(client, with_service_token):
    ingest(client, with_service_token, [msg(externalId="X", source="history")])
    conv = Conversation.objects.get(remote_jid=JID_MARIA)
    assert conv.awaiting_reply is False

    assert ingest(client, with_service_token, [msg(externalId="X")]).json() == {"received": 1, "created": 0}
    conv.refresh_from_db()
    assert conv.awaiting_reply is True
    assert ChatMessage.objects.get(conversation=conv).source == ChatMessage.Source.LIVE

    # A repeated live delivery after the reply does not re-open the conversation
    ingest(client, with_service_token, [msg(externalId="R", fromMe=True, timestamp="2026-12-06T12:10:00Z")])
    ingest(client, with_service_token, [msg(externalId="X")])
    conv.refresh_from_db()
    assert conv.awaiting_reply is False


def test_live_image_stored_with_type_and_caption(client, with_service_token):
    photo = msg(externalId="IMG_1", type=IMAGE_MESSAGE_TYPE, text="Minha carteirinha")
    bare = msg(externalId="IMG_2", type=IMAGE_MESSAGE_TYPE, text=None, timestamp="2026-12-06T12:01:00Z")
    assert ingest(client, with_service_token, [photo, bare]).json() == {"received": 2, "created": 2}

    saved = ChatMessage.objects.filter(conversation__remote_jid=JID_MARIA).order_by("external_id")
    assert [(m.external_id, m.type, m.text, m.source, m.transcript_status) for m in saved] == [
        ("IMG_1", IMAGE_MESSAGE_TYPE, "Minha carteirinha", "live", ""),
        ("IMG_2", IMAGE_MESSAGE_TYPE, "", "live", ""),
    ]


def test_live_delivery_without_reminder_flag_keeps_stored_reminder(client, with_service_token):
    reminder = msg(externalId="REM", fromMe=True, isReminder=True, source="history", timestamp="2026-12-06T12:10:00Z")
    ingest(client, with_service_token, [msg(), reminder])
    ingest(client, with_service_token, [{**reminder, "isReminder": False, "source": "live"}])
    conv = Conversation.objects.get(remote_jid=JID_MARIA)
    assert conv.awaiting_reply is True


def test_empty_push_name_takes_newest_name_from_older_history_batch(client, with_service_token):
    ingest(
        client, with_service_token, [msg(externalId="OUT", fromMe=True, pushName="", timestamp="2026-12-06T12:00:00Z")]
    )
    batch = [
        msg(externalId="H1", pushName="Nome Antigo", source="history", timestamp="2026-12-01T10:00:00Z"),
        msg(externalId="H5", pushName="Nome Novo", source="history", timestamp="2026-12-05T10:00:00Z"),
    ]
    ingest(client, with_service_token, batch)
    assert Conversation.objects.get(remote_jid=JID_MARIA).push_name == "Nome Novo"


def test_patient_matching_shared_family_unknown_and_lid(client, with_service_token):
    p1 = Patient.objects.create(name="Ana Família", phone="+5511987654321", sex="F")
    p2 = Patient.objects.create(name="Bruno Família", phone="+5511987654321", sex="M")
    Patient.objects.create(name="Sem Telefone", phone="", sex="F")

    ingest(client, with_service_token, [msg(remoteJid="551187654321@s.whatsapp.net", phone="+551187654321")])
    family = Conversation.objects.get(remote_jid="551187654321@s.whatsapp.net")
    assert family.phone == "+5511987654321"
    assert list(family.matched_patients()) == [p1, p2]
    assert normalize_phone("+551130000000") == "+551130000000"

    unknown = Conversation.objects.create(remote_jid="5511966666666@s.whatsapp.net", phone="+5511966666666")
    lid = Conversation.objects.create(remote_jid="9988776655@lid", phone="")
    assert list(unknown.matched_patients()) == []
    assert list(lid.matched_patients()) == []


def test_send_reply_validation_no_whatsapp_and_echo_dedup(client, with_service_token, monkeypatch):
    mock_send = MagicMock(return_value=SendResult(SendStatus.NO_WHATSAPP))
    monkeypatch.setattr(messaging, "send_message", mock_send)

    with pytest.raises(ReplyError):
        send_reply(Conversation.objects.create(remote_jid="99@lid", phone=""), "Olá")
    conv = Conversation.objects.create(remote_jid=JID_MARIA, phone=PHONE_MARIA, awaiting_reply=True)
    with pytest.raises(ReplyError):
        send_reply(conv, "   ")
    mock_send.assert_not_called()

    with pytest.raises(ReplyNoWhatsAppError):
        send_reply(conv, "Olá!")
    assert not ChatMessage.objects.exists()

    mock_send.return_value = SendResult(SendStatus.SENT, message_id="WA_OUT_1")
    sent = send_reply(conv, "Confirmado para amanhã às 14h!")

    kw = mock_send.call_args.kwargs
    assert (kw["phone"], kw["text"], kw["reference"].startswith("reply-")) == (PHONE_MARIA, sent.text, True)
    assert (sent.external_id, sent.from_me, sent.is_reminder, sent.source) == ("WA_OUT_1", True, False, "live")
    assert (conv.awaiting_reply, conv.last_message_at is not None) == (False, True)

    echo = msg(externalId="WA_OUT_1", fromMe=True, text=sent.text, timestamp=sent.timestamp.isoformat())
    assert ingest(client, with_service_token, [echo]).json() == {"received": 1, "created": 0}
    assert ChatMessage.objects.filter(conversation=conv, external_id="WA_OUT_1", from_me=True).count() == 1

    # Whole-second Baileys incoming after microsecond send_reply sets awaiting_reply = True
    Conversation.objects.filter(pk=conv.pk).update(last_message_at=sent.timestamp.replace(microsecond=500000))
    whole_sec = sent.timestamp.replace(microsecond=0).isoformat()
    ingest(client, with_service_token, [msg(externalId="WA_IN_AFTER", timestamp=whole_sec)])
    conv.refresh_from_db()
    assert conv.awaiting_reply is True
