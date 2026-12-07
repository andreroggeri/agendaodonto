"""Idempotent ingest of 1:1 WhatsApp messages pushed from apps/messaging."""

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime

from django.db import IntegrityError, transaction

from .models import ChatMessage, Conversation, resolve_phone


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


def _lock_or_create_conversation(remote_jid: str, phone: str) -> Conversation:
    if (conv := Conversation.objects.select_for_update().filter(remote_jid=remote_jid).first()) is not None:
        return conv
    try:
        with transaction.atomic():
            return Conversation.objects.create(remote_jid=remote_jid, phone=phone)
    except IntegrityError:
        return Conversation.objects.select_for_update().get(remote_jid=remote_jid)


def _apply_live_awaiting_reply(conversation: Conversation, item: MessageData, *, created: bool) -> None:
    if item.source != ChatMessage.Source.LIVE or not created:
        return
    if not item.from_me:
        if not conversation.muted:
            conversation.awaiting_reply = True
    elif not item.is_reminder:
        conversation.awaiting_reply = False


def _ingest_conversation_batch(remote_jid: str, items: Sequence[MessageData]) -> int:
    ordered = sorted(items, key=lambda item: item.timestamp)
    initial_phone = next((p for item in ordered if (p := resolve_phone(item.phone, remote_jid))), "")
    conversation = _lock_or_create_conversation(remote_jid, initial_phone)

    created_count = 0
    for item in ordered:
        prev_last = conversation.last_message_at
        if (resolved := resolve_phone(item.phone, remote_jid)) and conversation.phone != resolved:
            conversation.phone = resolved
        is_latest = not conversation.push_name or prev_last is None or item.timestamp >= prev_last
        if not item.from_me and item.push_name and is_latest:
            conversation.push_name = item.push_name
        _, created = upsert_chat_message(conversation, item)
        created_count += int(created)
        if prev_last is None or item.timestamp > prev_last:
            conversation.last_message_at = item.timestamp
        _apply_live_awaiting_reply(conversation, item, created=created)

    conversation.save(update_fields=["phone", "push_name", "awaiting_reply", "last_message_at", "updated_at"])
    return created_count


def ingest_messages(items: Sequence[MessageData]) -> dict[str, int]:
    """Ingest 1 or many WhatsApp messages idempotently within a transaction."""
    if not items:
        return {"received": 0, "created": 0}
    by_jid: defaultdict[str, list[MessageData]] = defaultdict(list)
    for item in items:
        by_jid[item.remote_jid].append(item)
    created_count = 0
    with transaction.atomic():
        for remote_jid in sorted(by_jid):
            created_count += _ingest_conversation_batch(remote_jid, by_jid[remote_jid])
    return {"received": len(items), "created": created_count}
