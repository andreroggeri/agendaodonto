"""Insurance card tasks: read live card photos (``ai`` queue) and the daily photo cleanup.

Logs, errors and return values carry metadata only (ids, counts, error class), never the photo,
OCR text, names or numbers.
"""

import logging
from dataclasses import dataclass
from functools import partial

from botocore.exceptions import BotoCoreError, ClientError
from celery import Task, shared_task
from celery.exceptions import OperationalError
from django.db import transaction
from django.utils import timezone

from ai import client as ai_client
from ai.client import AIDisabledError, AIError, AIPriority, AIUnavailableError, ModelSlot
from ai.tasks import AI_TASK_MAX_RETRIES, require_live_source, run_ai_task
from conversations.models import IMAGE_MESSAGE_TYPE, ChatMessage
from core.messaging import MessagingError, MessagingUnavailable, fetch_image
from dental_plans.models import DentalPlan

from . import photo_store
from .matching import match_patient
from .models import CardRead
from .reading import CardReading, UnreadableImageError, ocr_text, read_card
from .review import SINGLE_MATCHES, matches_patient

logger = logging.getLogger("cards")
_UNAVAILABLE = (MessagingUnavailable, BotoCoreError, ClientError)  # retried like a busy AI


def is_enabled() -> bool:
    """Card reading runs only when the photo store and the AI vision model are configured."""
    try:
        return photo_store.is_enabled() and bool(ai_client.resolve_model(ModelSlot.VISION))
    except AIDisabledError:
        return False


def photo_key(message_id: int) -> str:
    """Deterministic, so a retry finds the photo it already stored. No personal data in it."""
    return f"card-photos/{message_id}"


def enqueue_card_read(message_id: int) -> None:
    """Publish the read. A broker outage only loses this read: there is no row yet to mark."""
    try:
        read_insurance_card.delay(message_id, AIPriority.LOW)
    except OperationalError:
        logger.warning("cards.read_enqueue_failed message_id=%d", message_id)


@dataclass
class _Photo:
    key: str = ""
    data: bytes = b""
    mimetype: str = ""


@shared_task(bind=True)
def read_insurance_card(
    self: Task[[int, str], str | None], message_id: int, priority: str = AIPriority.LOW
) -> str | None:
    """Read one live incoming image: store the photo, OCR it, ask the vision model, match the Patient.

    A CardRead is saved only when the read ends as a card (``pending``) or fails (``failed``).
    Safe to re-run: it skips messages whose CardRead is not ``failed``, and reuses the stored photo.
    """
    message = (
        ChatMessage.objects.select_related("conversation")
        .filter(pk=message_id, type=IMAGE_MESSAGE_TYPE, from_me=False)
        .first()
    )
    if message is None or message.conversation.muted or not is_enabled():
        return "skipped"
    require_live_source(message.source)
    existing = CardRead.objects.filter(message=message).first()
    if existing is not None and existing.status != CardRead.Status.FAILED:
        return "skipped"

    photo = _Photo()
    work = partial(_read, message, photo, AIPriority(priority), had_row=existing is not None)

    def on_exhausted(exc: AIUnavailableError) -> str:
        cause = exc.__cause__ if isinstance(exc.__cause__, _UNAVAILABLE) else exc
        return _finish_failed(message, photo.key, type(cause).__name__)

    max_retries = 0 if priority == AIPriority.HIGH else AI_TASK_MAX_RETRIES
    return run_ai_task(self, work, max_retries=max_retries, on_exhausted=on_exhausted)


def _read(message: ChatMessage, photo: _Photo, priority: AIPriority, *, had_row: bool) -> str:
    try:
        _load_photo(message, photo)
        lines = ocr_text(photo.data)
        plans = list(DentalPlan.objects.values_list("name", flat=True))
        reading = read_card(photo.data, photo.mimetype, lines, plans, priority=priority)
    except _UNAVAILABLE as exc:
        raise AIUnavailableError("Messaging or the card photo store is unavailable.") from exc
    except AIUnavailableError:
        raise
    except MessagingError:
        logger.info("cards.read_skipped message_id=%d reason=not_a_live_image", message.id)
        return _finish_failed(message, "", "MessagingError") if had_row else "skipped"
    except UnreadableImageError:
        return _not_a_card(message, photo)
    except AIError as exc:
        return _finish_failed(message, photo.key, type(exc).__name__)
    if not reading.is_card:
        return _not_a_card(message, photo)
    return _save_pending(message, photo.key, reading)


def _load_photo(message: ChatMessage, photo: _Photo) -> None:
    """Reuse the stored photo, else download it and store it before any AI call."""
    key = photo_key(message.id)
    if (stored := photo_store.get(key)) is not None:
        photo.data, photo.mimetype = stored
    else:
        remote_jid = message.conversation.remote_jid
        photo.data, photo.mimetype = fetch_image(remote_jid, message.external_id, from_me=False)
        photo_store.put(key, photo.data, photo.mimetype)
    photo.key = key


def _not_a_card(message: ChatMessage, photo: _Photo) -> str:
    if photo.key:
        photo_store.delete(photo.key)
    CardRead.objects.filter(message=message).delete()  # a retried failed read that turns out not to be a card
    logger.info("cards.read_done message_id=%d status=not_a_card", message.id)
    return "not_a_card"


def _finish_failed(message: ChatMessage, key: str, error: str) -> str:
    read, _ = CardRead.objects.get_or_create(message=message, defaults={"status": CardRead.Status.FAILED})
    read.status = CardRead.Status.FAILED
    read.photo_key = key or read.photo_key
    read.attempts += 1
    read.error = error
    read.save(update_fields=["status", "photo_key", "attempts", "error", "updated_at"])
    logger.warning("cards.read_done message_id=%d status=failed error=%s", message.id, error)
    return CardRead.Status.FAILED


@transaction.atomic
def _save_pending(message: ChatMessage, key: str, reading: CardReading) -> str:
    match = match_patient(reading.card_number, reading.beneficiary_name, reading.birth_date, message.conversation.phone)
    read, _ = CardRead.objects.get_or_create(message=message)
    read.status = CardRead.Status.PENDING
    read.plan_name = reading.plan
    read.plan_text_read = reading.plan_text_read[:200]
    read.dental_plan = DentalPlan.objects.filter(name=reading.plan).first()
    read.card_number = reading.card_number[:50]
    read.beneficiary_name = reading.beneficiary_name[:200]
    read.birth_date = reading.birth_date
    read.expiry = reading.expiry
    read.product = reading.product[:200]
    read.sex_guess = reading.sex_guess
    read.match_kind = match.kind
    read.patient = match.patient
    read.photo_key = key
    read.attempts += 1
    read.error = ""
    # Nothing to review when the single matched Patient already has these values.
    read.auto_saved = (
        match.kind in SINGLE_MATCHES and match.patient is not None and matches_patient(read, match.patient)
    )
    if read.auto_saved:
        read.status = CardRead.Status.SAVED
    read.save()
    read.candidates.set(match.candidates)
    logger.info("cards.read_done message_id=%d status=%s match=%s", message.id, read.status, match.kind or "none")
    return read.status


@shared_task
def delete_expired_card_photos() -> int:
    """Daily: delete card photos older than photo_store.RETENTION and clear their keys. Safe to re-run."""
    expired = CardRead.objects.filter(created_at__lt=timezone.now() - photo_store.RETENTION).exclude(photo_key="")
    if cleared := expired.update(photo_key="", updated_at=timezone.now()):
        logger.info("cards.photo_keys_cleared count=%d", cleared)
    if not photo_store.is_enabled():
        return 0
    return photo_store.delete_expired()
