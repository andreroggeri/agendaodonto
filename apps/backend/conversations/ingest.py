"""Idempotent ingest of 1:1 WhatsApp messages pushed from apps/messaging."""

from dataclasses import dataclass
from datetime import datetime

from .models import ChatMessage, Conversation


@dataclass(frozen=True)
class MessageData:
    external_id: str
    from_me: bool
    type: str
    text: str
    timestamp: datetime
    source: str
    is_reminder: bool
    remote_jid: str = ""
    phone: str = ""
    push_name: str = ""


def upsert_chat_message(conversation: Conversation, data: MessageData) -> tuple[ChatMessage, bool]:
    """Idempotently store a ChatMessage on (conversation, external_id, from_me). Caller locks `conversation`."""
    existing = ChatMessage.objects.filter(
        conversation=conversation, external_id=data.external_id, from_me=data.from_me
    ).first()
    if existing is None:
        msg = ChatMessage.objects.create(
            conversation=conversation,
            external_id=data.external_id,
            from_me=data.from_me,
            type=data.type,
            text=data.text,
            timestamp=data.timestamp,
            source=data.source,
            is_reminder=data.is_reminder,
        )
        return msg, True

    changed: list[str] = []
    if not existing.is_reminder and data.is_reminder:
        existing.is_reminder = True
        changed.append("is_reminder")
    for field in ("text", "type"):
        if not getattr(existing, field) and getattr(data, field):
            setattr(existing, field, getattr(data, field))
            changed.append(field)
    if changed:
        existing.save(update_fields=changed)
    return existing, False
