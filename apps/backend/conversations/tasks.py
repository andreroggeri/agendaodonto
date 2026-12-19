"""Background Celery tasks for 1:1 WhatsApp conversations (routed to the ``ai`` queue)."""

import logging
from datetime import timedelta
from functools import partial

from celery import Task, shared_task
from celery.exceptions import OperationalError, Reject
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from ai.client import AIDisabledError, AIError, AIPriority, AIUnavailableError
from ai.tasks import AI_TASK_MAX_RETRIES, require_live_source, run_ai_task
from ai.whisper import resolve_whisper_url, transcribe_audio
from cards.models import CardRead
from core.messaging import MessagingError, MessagingUnavailable, fetch_audio

from .models import ACTIVE_SUGGESTION_STATUSES, AUDIO_MESSAGE_TYPE, ChatMessage, Conversation, SuggestedReply
from .style_corpus import index_style_pair, is_automated_reminder, latest_exchange_for_reply
from .suggestions import ReplyDraft, draft_suggestion

logger = logging.getLogger("conversations")


SUGGESTION_DEBOUNCE_SECONDS = 25


def _enqueue_suggested_reply(suggestion_id: int, priority: AIPriority, countdown: int) -> None:
    try:
        generate_suggested_reply.apply_async(args=(suggestion_id, priority.value), countdown=countdown, retry=False)
    except OperationalError:
        logger.warning("conversations.suggestion_enqueue_failed suggestion_id=%d", suggestion_id)
        SuggestedReply.objects.filter(pk=suggestion_id, status=SuggestedReply.Status.PENDING).update(
            status=SuggestedReply.Status.UNAVAILABLE, updated_at=timezone.now()
        )


def is_latest_live_message(conversation: Conversation, message: ChatMessage) -> bool:
    if message.source != ChatMessage.Source.LIVE or message.is_reminder:
        return False
    # WhatsApp timestamps are second-precision, so use receipt order within each second.
    second = message.timestamp.replace(microsecond=0)
    newer = Q(timestamp__gte=second + timedelta(seconds=1)) | Q(timestamp__gte=second, id__gt=message.id)
    return not conversation.messages.filter(newer, source=ChatMessage.Source.LIVE, is_reminder=False).exists()


def record_live_suggestion_message(conversation: Conversation, message: ChatMessage) -> None:
    """Update suggestion state for the latest live message while holding the conversation lock."""
    require_live_source(message.source)
    suggestions = conversation.suggested_replies
    if message.transcript and suggestions.filter(trigger_message=message).exists():
        return

    next_status = SuggestedReply.Status.REPLIED_ELSEWHERE if message.from_me else SuggestedReply.Status.SUPERSEDED
    suggestions.filter(status__in=ACTIVE_SUGGESTION_STATUSES).update(status=next_status, updated_at=timezone.now())
    if message.from_me or conversation.muted or not _has_draftable_content(message):
        return

    suggestion = suggestions.create(trigger_message=message)
    transaction.on_commit(partial(_enqueue_suggested_reply, suggestion.id, AIPriority.LOW, SUGGESTION_DEBOUNCE_SECONDS))


def _has_draftable_content(message: ChatMessage) -> bool:
    if message.text.strip() or message.transcript.strip():
        return True
    return CardRead.objects.filter(message=message).exclude(status=CardRead.Status.FAILED).exists()


def on_card_read_finished(conversation_id: int, message_id: int) -> None:
    """Draft again for a newly read card photo if it is still the latest live Patient message.

    Supersedes an attempt queued for the caption, so the draft sees the card, but never one the Dentist
    requested. Runs once per read.
    """
    with transaction.atomic():
        conversation = Conversation.objects.select_for_update().filter(pk=conversation_id).first()
        if conversation is None or conversation.muted:
            return
        active = conversation.suggested_replies.filter(status__in=ACTIVE_SUGGESTION_STATUSES)
        if active.filter(trigger_message__isnull=True).exists():
            return  # The Dentist asked for a draft; it outranks an automatic one.
        message = conversation.messages.filter(pk=message_id, from_me=False, source=ChatMessage.Source.LIVE).first()
        if message is not None and is_latest_live_message(conversation, message):
            record_live_suggestion_message(conversation, message)


def request_suggested_reply(conversation: Conversation, *, steering_hint: str = "") -> SuggestedReply:
    """Replace the active suggestion with an explicit high-priority request from the Dentist."""
    with transaction.atomic():
        locked = Conversation.objects.select_for_update().get(pk=conversation.pk)
        suggestions = locked.suggested_replies
        suggestions.filter(status__in=ACTIVE_SUGGESTION_STATUSES).update(
            status=SuggestedReply.Status.REGENERATED, updated_at=timezone.now()
        )
        # Interactive attempts are triggered by the Dentist. Keep the message link for automatic attempts.
        suggestion = suggestions.create(
            steering_hint=steering_hint,
            status=SuggestedReply.Status.UNAVAILABLE if locked.muted else SuggestedReply.Status.PENDING,
        )
        if not locked.muted:
            transaction.on_commit(partial(_enqueue_suggested_reply, suggestion.id, AIPriority.HIGH, 0))
    return suggestion


@shared_task(bind=True)
def generate_suggested_reply(self: Task[[int, str], None], suggestion_id: int, priority: str = AIPriority.LOW) -> None:
    """Skip closed attempts and publish only if the attempt is still pending when generation finishes.

    Automatic attempts retry transient AI failures under the ``ai.tasks`` policy. Dentist requests
    fail fast instead, so the Dentist sees "unavailable" and can ask again.
    """
    pending = SuggestedReply.objects.filter(pk=suggestion_id, status=SuggestedReply.Status.PENDING)
    suggestion = pending.select_related("conversation", "trigger_message").first()
    if suggestion is None:
        return

    if priority == AIPriority.LOW:
        if suggestion.trigger_message is None:
            pending.update(status=SuggestedReply.Status.SUPERSEDED, updated_at=timezone.now())
            return
        require_live_source(suggestion.trigger_message.source)
    if suggestion.conversation.muted:
        _close_attempt(suggestion, None)
        return

    def mark_unavailable(exc: AIError) -> None:
        logger.info("conversations.suggestion_failed suggestion_id=%d error=%s", suggestion_id, type(exc).__name__)
        pending.update(status=SuggestedReply.Status.UNAVAILABLE, updated_at=timezone.now())

    def work() -> None:
        try:
            draft = draft_suggestion(
                suggestion.conversation, priority=AIPriority(priority), steering_hint=suggestion.steering_hint
            )
        except AIUnavailableError:
            raise
        except AIError as exc:
            mark_unavailable(exc)
            return
        _close_attempt(suggestion, draft)

    run_ai_task(
        self, work, max_retries=0 if priority == AIPriority.HIGH else AI_TASK_MAX_RETRIES, on_exhausted=mark_unavailable
    )


def _close_attempt(suggestion: SuggestedReply, draft: ReplyDraft | None) -> None:
    """Publish ``draft`` or supersede the attempt, whichever applies once generation is over."""
    with transaction.atomic():
        # Inbound messages, regenerate requests and mute changes all write this row, so they wait for us.
        conversation = Conversation.objects.select_for_update().get(pk=suggestion.conversation_id)
        pending = SuggestedReply.objects.filter(pk=suggestion.pk, status=SuggestedReply.Status.PENDING)
        if draft is None or conversation.muted:
            pending.update(status=SuggestedReply.Status.SUPERSEDED, updated_at=timezone.now())
            return
        pending.update(
            status=SuggestedReply.Status.READY if draft.action == "draft" else SuggestedReply.Status.NEEDS_DENTIST,
            draft_text=draft.reply,
            category=draft.category,
            confidence=draft.confidence,
            abstention_reason=draft.reason,
            model=draft.model,
            latency_ms=draft.latency_ms,
            prompt_tokens=draft.prompt_tokens,
            completion_tokens=draft.completion_tokens,
            action_proposed=draft.action_proposed,
            action_outcome=SuggestedReply.ActionOutcome.BLOCKED if draft.action_check.blocked else "",
            action_blocked_reason=draft.action_check.blocked_reason,
            action_times_unverified=draft.action_times_unverified,
            updated_at=timezone.now(),
        )


def on_voice_note_transcribed(conversation_id: int, message_id: int) -> None:
    with transaction.atomic():
        conversation = Conversation.objects.select_for_update().filter(pk=conversation_id).first()
        if conversation is None or conversation.muted:
            return
        message = conversation.messages.filter(pk=message_id, from_me=False, source=ChatMessage.Source.LIVE).first()
        if message is not None and message.transcript.strip() and is_latest_live_message(conversation, message):
            record_live_suggestion_message(conversation, message)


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
