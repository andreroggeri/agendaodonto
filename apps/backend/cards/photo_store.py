"""Private store for Insurance card photos, in a bucket on the cluster's Garage S3 endpoint.

Nothing else in the app talks to S3. Postgres keeps only the object key.
Every photo is gone RETENTION after it arrived: `get` stops returning it, and the daily
`cards.tasks.delete_expired_card_photos` job deletes it.

Photo bytes are never logged, only metadata (key, size, content type).
"""

import logging
from datetime import datetime, timedelta
from typing import TYPE_CHECKING

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from django.conf import settings
from django.utils import timezone

if TYPE_CHECKING:
    from mypy_boto3_s3 import S3Client

RETENTION = timedelta(days=30)

logger = logging.getLogger(__name__)


class PhotoStoreDisabled(Exception):
    """The card photo store is not configured."""


def is_enabled() -> bool:
    """True when the S3 endpoint and credentials are set. Card capture is off otherwise."""
    return bool(
        settings.CARD_PHOTOS_S3_ENDPOINT
        and settings.CARD_PHOTOS_S3_ACCESS_KEY_ID
        and settings.CARD_PHOTOS_S3_SECRET_ACCESS_KEY
    )


def put(key: str, data: bytes, content_type: str) -> None:
    _client().put_object(Bucket=_bucket(), Key=key, Body=data, ContentType=content_type)
    logger.info("Stored card photo %s (%d bytes, %s)", key, len(data), content_type)


def get(key: str, *, now: datetime | None = None) -> tuple[bytes, str] | None:
    """The photo's bytes and content type, or None when it is missing or past RETENTION."""
    try:
        response = _client().get_object(Bucket=_bucket(), Key=key)
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
            return None
        raise
    body = response["Body"]
    if _expired(response["LastModified"], now):
        body.close()
        return None
    return body.read(), response.get("ContentType") or "application/octet-stream"


def delete(key: str) -> None:
    """Delete the photo. Deleting a missing key is fine."""
    _client().delete_object(Bucket=_bucket(), Key=key)
    logger.info("Deleted card photo %s", key)


def delete_expired(*, now: datetime | None = None) -> int:
    """Delete every photo older than RETENTION. Returns how many were deleted."""
    client = _client()
    bucket = _bucket()
    deleted = 0
    for page in client.get_paginator("list_objects_v2").paginate(Bucket=bucket):
        for item in page.get("Contents", []):
            if _expired(item["LastModified"], now):
                client.delete_object(Bucket=bucket, Key=item["Key"])
                deleted += 1
    logger.info("Deleted %d expired card photos", deleted)
    return deleted


def _expired(last_modified: datetime, now: datetime | None) -> bool:
    return last_modified < (now or timezone.now()) - RETENTION


def _bucket() -> str:
    return settings.CARD_PHOTOS_S3_BUCKET


def _client() -> "S3Client":
    if not is_enabled():
        raise PhotoStoreDisabled("Card photo store is not configured.")
    return boto3.client(
        "s3",
        endpoint_url=settings.CARD_PHOTOS_S3_ENDPOINT,
        region_name=settings.CARD_PHOTOS_S3_REGION,
        aws_access_key_id=settings.CARD_PHOTOS_S3_ACCESS_KEY_ID,
        aws_secret_access_key=settings.CARD_PHOTOS_S3_SECRET_ACCESS_KEY,
        config=Config(
            # Garage serves buckets by path, not by subdomain.
            s3={"addressing_style": "path"},
            connect_timeout=5,
            read_timeout=30,
            retries={"mode": "standard", "max_attempts": 3},
        ),
    )
