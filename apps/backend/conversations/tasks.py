"""Background Celery tasks for 1:1 WhatsApp conversations (routed to the ``ai`` queue)."""

import logging

from celery import Task, shared_task
from celery.exceptions import OperationalError, Reject

from ai.client import AIDisabledError, AIError, AIPriority, AIUnavailableError
from ai.tasks import require_live_source, run_ai_task
from ai.whisper import resolve_whisper_url, transcribe_audio
from core.messaging import MessagingError, MessagingUnavailable, fetch_audio

from .models import AUDIO_MESSAGE_TYPE, ChatMessage
from .style_corpus import index_style_pair, is_automated_reminder, latest_exchange_for_reply

logger = logging.getLogger("conversations")


def on_voice_note_transcribed(conversation_id: int, message_id: int) -> None:
    """Seam for downstream pipelines (e.g. debounced AI suggested replies in #411)."""
    del conversation_id, message_id


def _set_status(message: ChatMessage, status: str) -> None:
    if message.transcript_status == status:
        return
    rows = ChatMessage.objects.filter(pk=message.pk)
    if status != ChatMessage.TranscriptStatus.DONE:
        # An overlapping task may already have saved the transcript; never downgrade "done".
        rows = rows.exclude(transcript_status=ChatMessage.TranscriptStatus.DONE)
    if rows.update(transcript_status=status):
        message.transcript_status = status


def _fetch_and_transcribe(message: ChatMessage) -> str:
    resolve_whisper_url()
    try:
        audio_bytes, mimetype = fetch_audio(
            message.conversation.remote_jid, message.external_id, from_me=message.from_me
        )
    except MessagingUnavailable as exc:
        raise AIUnavailableError("Messaging service unavailable while fetching audio.") from exc
    return transcribe_audio(audio_bytes, mimetype, language="pt")


@shared_task(bind=True)
def transcribe_voice_note(self: Task[[int], str | None], message_id: int) -> str | None:
    """Fetch a live WhatsApp audio note transiently, transcribe via whisper.cpp, and persist text only."""
    message = ChatMessage.objects.select_related("conversation").filter(pk=message_id).first()
    if message is None:
        return None

    require_live_source(message.source)

    if message.type != AUDIO_MESSAGE_TYPE:
        return None
    if message.transcript:
        _set_status(message, ChatMessage.TranscriptStatus.DONE)
        return None
    if message.conversation.muted:
        if message.transcript_status == ChatMessage.TranscriptStatus.PENDING:
            _set_status(message, "")
        return None

    def work() -> str | None:
        try:
            transcript = _fetch_and_transcribe(message)
        except AIDisabledError:
            _set_status(message, ChatMessage.TranscriptStatus.FAILED)
            raise
        except AIUnavailableError:
            raise
        except (AIError, MessagingError) as exc:
            logger.warning("conversations.transcribe_failed message_id=%d error=%s", message.id, type(exc).__name__)
            _set_status(message, ChatMessage.TranscriptStatus.FAILED)
            return None

        message.transcript = transcript
        message.transcript_status = ChatMessage.TranscriptStatus.DONE
        message.save(update_fields=["transcript", "transcript_status"])
        on_voice_note_transcribed(message.conversation_id, message.id)
        # Return status, never raw transcript, because Celery logs task return values at INFO.
        return ChatMessage.TranscriptStatus.DONE

    def on_exhausted(_exc: AIUnavailableError) -> None:
        _set_status(message, ChatMessage.TranscriptStatus.FAILED)

    try:
        return run_ai_task(self, work, on_exhausted=on_exhausted)
    except Reject:
        # Celery raises Reject when it cannot publish the retry; nothing will run again, so do not stay "pending".
        _set_status(message, ChatMessage.TranscriptStatus.FAILED)
        raise


def enqueue_transcription(message_id: int) -> None:
    """Publish the task; if the broker is down, mark the message failed so it never sits in "pending"."""
    try:
        transcribe_voice_note.delay(message_id)
    except OperationalError:
        logger.warning("conversations.transcribe_enqueue_failed message_id=%d", message_id)
        ChatMessage.objects.filter(pk=message_id, transcript_status=ChatMessage.TranscriptStatus.PENDING).update(
            transcript_status=ChatMessage.TranscriptStatus.FAILED
        )


@shared_task(bind=True)
def index_dentist_reply(self: Task[[int], str | None], message_id: int) -> str | None:
    """Index a live Dentist reply paired with its preceding Patient burst into StyleExample."""
    message = ChatMessage.objects.select_related("conversation").filter(pk=message_id).first()
    if message is None:
        return "skipped"
    require_live_source(message.source)
    if not message.from_me or message.conversation.muted or is_automated_reminder(message):
        return "skipped"
    if (pair := latest_exchange_for_reply(message)) is None:
        return "skipped"

    def work() -> str:
        try:
            example = index_style_pair(message.conversation, pair, priority=AIPriority.LOW)
        except (AIDisabledError, AIUnavailableError):
            raise
        except AIError as exc:
            logger.warning("conversations.style_index_failed message_id=%d error=%s", message.id, type(exc).__name__)
            return "skipped"
        return "indexed" if example is not None else "skipped"

    return run_ai_task(self, work)
