"""Card photo store against a mocked S3 (moto intercepts botocore's HTTP requests)."""

import logging
from datetime import timedelta

import boto3
import pytest
from django.utils import timezone
from moto import mock_aws

from cards import photo_store
from cards.tasks import delete_expired_card_photos

ENDPOINT = "http://garage.test:3900"
BUCKET = "agendaodonto-card-photos"
PHOTO = b"\xff\xd8\xff\xe0 fake jpeg bytes"


@pytest.fixture
def s3(settings, monkeypatch):
    monkeypatch.setenv("MOTO_S3_CUSTOM_ENDPOINTS", ENDPOINT)
    settings.CARD_PHOTOS_S3_ENDPOINT = ENDPOINT
    settings.CARD_PHOTOS_S3_BUCKET = BUCKET
    settings.CARD_PHOTOS_S3_REGION = "garage"
    settings.CARD_PHOTOS_S3_ACCESS_KEY_ID = "test-key"
    settings.CARD_PHOTOS_S3_SECRET_ACCESS_KEY = "test-secret"
    with mock_aws():
        client = boto3.client(
            "s3",
            endpoint_url=ENDPOINT,
            region_name="us-east-1",
            aws_access_key_id="test-key",
            aws_secret_access_key="test-secret",
        )
        client.create_bucket(Bucket=BUCKET)
        yield client


@pytest.fixture
def disabled(settings):
    """Pins the "off" state so exported CARD_PHOTOS_S3_* env vars never reach a real S3."""
    settings.CARD_PHOTOS_S3_ENDPOINT = ""
    settings.CARD_PHOTOS_S3_ACCESS_KEY_ID = ""
    settings.CARD_PHOTOS_S3_SECRET_ACCESS_KEY = ""
    settings.CARD_PHOTOS_S3_BUCKET = BUCKET
    settings.CARD_PHOTOS_S3_REGION = "garage"


def later(days):
    return timezone.now() + timedelta(days=days)


def test_disabled_by_default(disabled):
    assert photo_store.is_enabled() is False
    with pytest.raises(photo_store.PhotoStoreDisabled):
        photo_store.put("k", PHOTO, "image/jpeg")


@pytest.mark.parametrize(
    "missing", ["CARD_PHOTOS_S3_ENDPOINT", "CARD_PHOTOS_S3_ACCESS_KEY_ID", "CARD_PHOTOS_S3_SECRET_ACCESS_KEY"]
)
def test_disabled_when_any_required_setting_is_blank(s3, settings, missing):
    setattr(settings, missing, "")

    assert photo_store.is_enabled() is False


def test_put_then_get_returns_bytes_and_content_type(s3):
    photo_store.put("cards/1.jpg", PHOTO, "image/jpeg")

    assert photo_store.get("cards/1.jpg") == (PHOTO, "image/jpeg")


def test_get_missing_key_returns_none(s3):
    assert photo_store.get("cards/nope.jpg") is None


def test_get_after_retention_returns_none(s3):
    photo_store.put("cards/1.jpg", PHOTO, "image/jpeg")

    assert photo_store.get("cards/1.jpg", now=later(29)) is not None
    assert photo_store.get("cards/1.jpg", now=later(31)) is None


def test_delete_removes_the_photo_and_is_idempotent(s3):
    photo_store.put("cards/1.jpg", PHOTO, "image/jpeg")

    photo_store.delete("cards/1.jpg")
    photo_store.delete("cards/1.jpg")

    assert photo_store.get("cards/1.jpg") is None


def test_delete_expired_only_removes_photos_past_retention(s3):
    photo_store.put("cards/1.jpg", PHOTO, "image/jpeg")
    photo_store.put("cards/2.jpg", PHOTO, "image/jpeg")

    assert photo_store.delete_expired(now=later(29)) == 0
    assert photo_store.delete_expired(now=later(31)) == 2
    assert photo_store.delete_expired(now=later(31)) == 0
    assert s3.list_objects_v2(Bucket=BUCKET)["KeyCount"] == 0


@pytest.mark.django_db
def test_cleanup_task_deletes_nothing_recent(s3):
    photo_store.put("cards/1.jpg", PHOTO, "image/jpeg")

    assert delete_expired_card_photos() == 0
    assert photo_store.get("cards/1.jpg") == (PHOTO, "image/jpeg")


@pytest.mark.django_db
def test_cleanup_task_is_a_noop_when_disabled(disabled):
    assert delete_expired_card_photos() == 0


def test_photo_bytes_are_never_logged(s3, caplog):
    caplog.set_level(logging.DEBUG)

    photo_store.put("cards/1.jpg", PHOTO, "image/jpeg")
    photo_store.get("cards/1.jpg")
    photo_store.delete("cards/1.jpg")

    assert "cards/1.jpg" in caplog.text
    assert "fake jpeg bytes" not in caplog.text
