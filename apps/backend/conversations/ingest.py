"""Idempotent ingest of 1:1 WhatsApp messages pushed from apps/messaging."""

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from functools import partial

from django.db import IntegrityError, transaction

from cards import tasks as card_tasks

from .models import AUDIO_MESSAGE_TYPE, IMAGE_MESSAGE_TYPE, ChatMessage, Conversation, resolve_phone
from .style_corpus import is_automated_reminder
from .tasks import enqueue_transcription, index_dentist_reply, is_latest_live_message, record_live_suggestion_message

# Messaging forwards only 1:1 chats; this keeps groups out of card reading even if one slips through.
ONE_TO_ONE_JID_SUFFIXES = ("@s.whatsapp.net", "@lid")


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


def _wants_transcript(conversation: Conversation, msg: ChatMessage | MessageData) -> bool:
    """Only live incoming voice notes in unmuted conversations get transcribed."""
    return (
        msg.source == ChatMessage.Source.LIVE
        and not msg.from_me
        and msg.type == AUDIO_MESSAGE_TYPE
        and not conversation.muted
    )


def _wants_card_read(conversation: Conversation, msg: ChatMessage | MessageData) -> bool:
    """Only live incoming images in unmuted 1:1 conversations, and only when card reading is on."""
    return (
        msg.source == ChatMessage.Source.LIVE
        and not msg.from_me
        and msg.type == IMAGE_MESSAGE_TYPE
        and not conversation.muted
        and conversation.remote_jid.endswith(ONE_TO_ONE_JID_SUFFIXES)
        and card_tasks.is_enabled()
    )


def _should_index_reply(conversation: Conversation, msg: ChatMessage) -> bool:
    return (
        msg.source == ChatMessage.Source.LIVE
        and msg.from_me
        and not conversation.muted
        and bool(msg.text.strip())
        and not is_automated_reminder(msg)
    )


def _create_chat_message(conversation: Conversation, data: MessageData) -> ChatMessage:
    should_transcribe = _wants_transcript(conversation, data)
    message = ChatMessage.objects.create(
        conversation=conversation,
        external_id=data.external_id,
        from_me=data.from_me,
        type=data.type,
        text=data.text,
        transcript_status=ChatMessage.TranscriptStatus.PENDING if should_transcribe else "",
        timestamp=data.timestamp,
        source=data.source,
        is_reminder=data.is_reminder,
    )
    if is_latest_live_message(conversation, message):
        conversation.awaiting_reply = not conversation.muted and not message.from_me
        record_live_suggestion_message(conversation, message)
    if should_transcribe:
        transaction.on_commit(partial(enqueue_transcription, message.id))
    if _wants_card_read(conversation, message):
        transaction.on_commit(partial(card_tasks.enqueue_card_read, message.id))
    if _should_index_reply(conversation, message):
        transaction.on_commit(lambda: index_dentist_reply.delay(message.id), robust=True)
    return message


def upsert_chat_message(conversation: Conversation, data: MessageData) -> tuple[ChatMessage, bool]:
    """Idempotently store a message and update the locked conversation's inbox state."""
    existing = ChatMessage.objects.filter(
        conversation=conversation, external_id=data.external_id, from_me=data.from_me
    ).first()
    if existing is None:
        return _create_chat_message(conversation, data), True

    first_live = data.source == ChatMessage.Source.LIVE and existing.source == ChatMessage.Source.HISTORY
    changed = _update_existing(conversation, existing, data, first_live=first_live)
    if first_live and is_latest_live_message(conversation, existing):
        conversation.awaiting_reply = not conversation.muted and not existing.from_me
        record_live_suggestion_message(conversation, existing)
    elif "text" in changed and _gained_suggestion_text(conversation, existing):
        record_live_suggestion_message(conversation, existing)
    return existing, False


def _update_existing(
    conversation: Conversation, existing: ChatMessage, data: MessageData, *, first_live: bool
) -> list[str]:
    changed: list[str] = []
    # Queue once, when this delivery makes the message eligible (first live copy, or its type arrives late).
    was_wanted = _wants_transcript(conversation, existing)
    card_was_wanted = _wants_card_read(conversation, existing)
    if first_live:
        existing.source = ChatMessage.Source.LIVE
        changed.append("source")
    if not existing.is_reminder and data.is_reminder:
        existing.is_reminder = True
        changed.append("is_reminder")
    for field in ("text", "type"):
        if not getattr(existing, field) and getattr(data, field):
            setattr(existing, field, getattr(data, field))
            changed.append(field)
    queue_transcript = not was_wanted and not existing.transcript_status and _wants_transcript(conversation, existing)
    if queue_transcript:
        existing.transcript_status = ChatMessage.TranscriptStatus.PENDING
        changed.append("transcript_status")
    if changed:
        existing.save(update_fields=changed)
    if queue_transcript:
        transaction.on_commit(partial(enqueue_transcription, existing.id))
    if not card_was_wanted and _wants_card_read(conversation, existing):
        transaction.on_commit(partial(card_tasks.enqueue_card_read, existing.id))
    return changed


def _gained_suggestion_text(conversation: Conversation, message: ChatMessage) -> bool:
    """A latest live Patient message that arrived empty and now has text, with no attempt yet."""
    return (
        not message.from_me
        and is_latest_live_message(conversation, message)
        and not conversation.suggested_replies.filter(trigger_message=message).exists()
    )


def _lock_or_create_conversation(remote_jid: str, phone: str) -> Conversation:
    if (conv := Conversation.objects.select_for_update().filter(remote_jid=remote_jid).first()) is not None:
        return conv
    try:
        with transaction.atomic():
            return Conversation.objects.create(remote_jid=remote_jid, phone=phone)
    except IntegrityError:
        return Conversation.objects.select_for_update().get(remote_jid=remote_jid)


def _ingest_conversation_batch(remote_jid: str, items: Sequence[MessageData]) -> int:
    ordered = sorted(items, key=lambda item: item.timestamp)
    initial_phone = next((p for item in ordered if (p := resolve_phone(item.phone, remote_jid))), "")
    conversation = _lock_or_create_conversation(remote_jid, initial_phone)

    created_count = 0
    name_set_in_batch = False  # items are oldest first, so a later name in this batch is newer
    for item in ordered:
        prev_last = conversation.last_message_at
        if (resolved := resolve_phone(item.phone, remote_jid)) and conversation.phone != resolved:
            conversation.phone = resolved
        is_latest = not conversation.push_name or name_set_in_batch or prev_last is None or item.timestamp >= prev_last
        if not item.from_me and item.push_name and is_latest:
            conversation.push_name = item.push_name
            name_set_in_batch = True
        _, created = upsert_chat_message(conversation, item)
        created_count += int(created)
        if prev_last is None or item.timestamp > prev_last:
            conversation.last_message_at = item.timestamp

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
