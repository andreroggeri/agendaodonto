from unittest.mock import MagicMock

import pytest

from conversations.models import ChatMessage, Conversation, normalize_phone
from conversations.services import ReplyError, ReplyNoWhatsAppError, send_reply
from core import messaging
from core.messaging import SendResult, SendStatus
from patients.models import Patient

pytestmark = pytest.mark.django_db

JID_MARIA = "5511999999999@s.whatsapp.net"
PHONE_MARIA = "+5511999999999"


def test_patient_matching_shared_family_unknown_and_lid():
    p1 = Patient.objects.create(name="Ana Família", phone="+5511987654321", sex="F")
    p2 = Patient.objects.create(name="Bruno Família", phone="+5511987654321", sex="M")
    Patient.objects.create(name="Sem Telefone", phone="", sex="F")

    family = Conversation.objects.create(
        remote_jid="551187654321@s.whatsapp.net", phone=normalize_phone("+551187654321")
    )
    assert family.phone == "+5511987654321"
    assert list(family.matched_patients()) == [p1, p2]
    assert normalize_phone("+551130000000") == "+551130000000"

    unknown = Conversation.objects.create(remote_jid="5511966666666@s.whatsapp.net", phone="+5511966666666")
    lid = Conversation.objects.create(remote_jid="9988776655@lid", phone="")
    assert list(unknown.matched_patients()) == []
    assert list(lid.matched_patients()) == []


def test_send_reply_validation_no_whatsapp_and_echo_dedup(monkeypatch):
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
