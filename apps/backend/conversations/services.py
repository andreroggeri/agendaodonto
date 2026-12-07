"""Outbound reply sending for 1:1 WhatsApp conversations."""

from functools import partial
from uuid import uuid4

from django.db import transaction
from django.utils import timezone

from core import messaging
from core.messaging import SendStatus

from .ingest import MessageData, upsert_chat_message
from .models import ChatMessage, Conversation
from .style_corpus import is_automated_reminder
from .tasks import index_dentist_reply


class ReplyError(Exception):
    """The reply could not be sent."""


class ReplyNoWhatsAppError(ReplyError):
    """The conversation's phone number is not registered on WhatsApp."""


def send_reply(conversation: Conversation, text: str) -> ChatMessage:
    """Send a manual reply to `conversation` via messaging and persist it idempotently."""
    phone, body = conversation.phone.strip(), text.strip()
    if not phone:
        raise ReplyError("Conversa sem telefone.")
    if not body:
        raise ReplyError("A mensagem não pode estar vazia.")

    reference = f"reply-{uuid4()}"
    result = messaging.send_message(phone=phone, text=body, reference=reference)
    if result.status == SendStatus.NO_WHATSAPP:
        raise ReplyNoWhatsAppError("Este número não está no WhatsApp.")

    now = timezone.now()
    data = MessageData(result.message_id or reference, True, "conversation", body, now, ChatMessage.Source.LIVE, False)
    with transaction.atomic():
        locked = Conversation.objects.select_for_update().get(pk=conversation.pk)
        message, created, _ = upsert_chat_message(locked, data)
        if not created and not locked.muted and not is_automated_reminder(message):
            transaction.on_commit(partial(index_dentist_reply.delay, message.id))
        if locked.last_message_at is None or now > locked.last_message_at:
            locked.last_message_at = now
        locked.awaiting_reply = False
        locked.save(update_fields=["last_message_at", "awaiting_reply", "updated_at"])

    conversation.last_message_at, conversation.awaiting_reply = locked.last_message_at, locked.awaiting_reply
    return message
