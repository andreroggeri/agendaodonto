"""Sending Reminders. Rules: docs/specs/phase-1.md, "Reminder behaviour".

`send_due_reminders` (Celery beat, every 5 minutes) queues one `send_reminder` task per due,
planned Reminder. A Reminder is never sent twice:
- The sweep marks what it queues (`queued_at`), so overlapping sweeps don't queue it again while
  its task, retries included, is still going. One left queued longer than QUEUED_STALE (a lost
  task) is queued again.
- `send_reminder` locks the Reminder row (waiting if another task or re-planning holds it) and
  only sends while it is still planned, then records the result before the lock is released.
- The send uses reference "reminder-<id>", and messaging sends each reference at most once.
"""

import logging
from datetime import timedelta

from celery import Task, shared_task
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from core.messaging import MessagingError, MessagingUnavailable, SendStatus, send_message

from .models import Reminder
from .planning import ReminderStatus

MAX_RETRIES = 5
# Retry after 1, 2, 4, 8, 16 minutes: about half an hour in all.
RETRY_BASE_SECONDS = 60
# Longer than a task with all its retries takes (about 34 minutes).
QUEUED_STALE = timedelta(minutes=45)

logger = logging.getLogger(__name__)

RESULT_STATUS = {SendStatus.SENT: ReminderStatus.SENT, SendStatus.NO_WHATSAPP: ReminderStatus.NO_WHATSAPP}


@shared_task
def send_due_reminders() -> int:
    """Queue a send for every due, planned Reminder not already queued."""
    now = timezone.now()
    with transaction.atomic():
        due = Reminder.objects.select_for_update(skip_locked=True).filter(
            Q(queued_at__isnull=True) | Q(queued_at__lt=now - QUEUED_STALE),
            status=ReminderStatus.PLANNED,
            due_at__lte=now,
        )
        ids = list(due.values_list("pk", flat=True))
        Reminder.objects.filter(pk__in=ids).update(queued_at=now)
        for pk in ids:
            transaction.on_commit(lambda pk=pk: send_reminder.delay(pk))
    return len(ids)


@shared_task(bind=True, max_retries=MAX_RETRIES)
def send_reminder(self: Task[[int], str | None], reminder_id: int) -> str | None:
    """Send one Reminder and record the result. Retries while messaging is unavailable."""
    with transaction.atomic():
        reminder = (
            Reminder.objects.select_for_update(of=("self",))
            .select_related("appointment__patient", "rule")
            .filter(pk=reminder_id, status=ReminderStatus.PLANNED)
            .first()
        )
        # Gone, or already handled (e.g. by a task that held the lock before us).
        if reminder is None:
            return None
        now = timezone.now()
        if reminder.due_at > now:
            # Moved to a later time since it was queued; a later sweep queues it again.
            _record(reminder, queued_at=None)
            return None
        if reminder.appointment.start <= now:
            # Late (e.g. after an outage) and the Appointment already began: never send.
            _record(reminder, status=ReminderStatus.SKIPPED, detail="A consulta já começou.")
            return reminder.status
        try:
            result = send_message(reminder.appointment.patient.phone, reminder.message(), f"reminder-{reminder.pk}")
        except MessagingUnavailable as exc:
            # MAX_RETRIES, not self.max_retries: same value, but Celery types that one as int | None.
            if self.request.retries >= MAX_RETRIES:
                logger.warning("Reminder %s failed after %s retries: %s", reminder.pk, self.max_retries, exc)
                _record(reminder, status=ReminderStatus.FAILED, detail=str(exc))
                return reminder.status
            _record(reminder, detail=str(exc))
            error = exc
        except MessagingError as exc:
            # Includes a send that timed out and may have gone out: messaging won't resend it.
            logger.warning("Reminder %s failed: %s", reminder.pk, exc)
            _record(reminder, status=ReminderStatus.FAILED, detail=str(exc))
            return reminder.status
        else:
            sent_at = now if result.status == SendStatus.SENT else None
            _record(reminder, status=RESULT_STATUS[result.status], sent_at=sent_at, detail="")
            return reminder.status
    # Outside the transaction, so the detail above is saved and the lock released first.
    raise self.retry(exc=error, countdown=RETRY_BASE_SECONDS * 2**self.request.retries)


def _record(reminder: Reminder, **fields: object) -> None:
    for name, value in fields.items():
        setattr(reminder, name, value)
    reminder.save(update_fields=list(fields))
