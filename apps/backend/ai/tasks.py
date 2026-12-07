"""Shared helpers and retry policy for background AI Celery tasks on the ``ai`` queue.

AI tasks route to ``queue="ai"`` (via ``CELERY_TASK_ROUTES``) so AI workloads never delay
Reminders. WhatsApp-triggered pipelines must call ``require_live_source(source)`` so ``history``
backfill messages never trigger AI.
"""

import logging
from collections.abc import Callable
from typing import Any

from celery import Task

from .client import AIDisabledError, AIUnavailableError

AI_QUEUE = "ai"
LIVE_SOURCE = "live"

# Exponential backoff capped at 15 min: 1, 2, 4, 8, 15, 15 min (~45 min total retry window).
AI_TASK_MAX_RETRIES = 6
AI_RETRY_BASE_SECONDS = 60
AI_RETRY_MAX_DELAY_SECONDS = 15 * 60

logger = logging.getLogger("ai")


def require_live_source(source: str) -> None:
    """Reject any non-live message source (e.g. ``"history"`` backfill) before AI runs."""
    if source != LIVE_SOURCE:
        raise ValueError(f"AI pipelines only accept source={LIVE_SOURCE!r}, got {source!r}.")


def retry_countdown(retries: int) -> int:
    """Return bounded exponential backoff delay in seconds for ``retries`` (0-based)."""
    delay: int = AI_RETRY_BASE_SECONDS * (2 ** max(retries, 0))
    return min(delay, AI_RETRY_MAX_DELAY_SECONDS)


def run_ai_task[T](
    task: Task[Any, Any],
    fn: Callable[[], T],
    *,
    max_retries: int = AI_TASK_MAX_RETRIES,
    on_exhausted: Callable[[AIUnavailableError], T] | None = None,
) -> T | None:
    """Run ``fn`` with bounded backoff on ``AIUnavailableError`` and clean skip on ``AIDisabledError``."""
    try:
        return fn()
    except AIDisabledError:
        logger.info("ai.task_skipped task=%s reason=disabled", task.name)
        return None
    except AIUnavailableError as exc:
        retries = task.request.retries
        if retries >= max_retries:
            logger.warning("ai.task_exhausted task=%s retries=%d", task.name, retries)
            return on_exhausted(exc) if on_exhausted is not None else None
        countdown = retry_countdown(retries)
        logger.warning(
            "ai.task_retry task=%s attempt=%d/%d countdown=%ds", task.name, retries + 1, max_retries, countdown
        )
        raise task.retry(exc=exc, countdown=countdown, max_retries=max_retries) from None
