from celery import shared_task

from . import photo_store


@shared_task
def delete_expired_card_photos() -> int:
    """Daily: delete card photos older than photo_store.RETENTION. No-op when the store is off; safe to re-run."""
    if not photo_store.is_enabled():
        return 0
    return photo_store.delete_expired()
