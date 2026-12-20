"""Insurance card read pipeline: which images are read, and the read task end to end.

Outermost layers only: `responses` for messaging, moto for S3, an httpx mock transport for the AI.
RapidOCR runs for real on a made-up card image.
"""

import json
import logging
from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from unittest.mock import MagicMock

import boto3
import httpx2
import openai
import pytest
import responses
from django.core.cache import cache
from django.utils import timezone
from moto import mock_aws

from ai.tasks import AI_TASK_MAX_RETRIES
from cards import tasks as card_tasks
from cards.models import CardRead
from cards.reading import CardReading
from config.celery import app as celery_app
from conversations import tasks as conversation_tasks
from conversations.models import IMAGE_MESSAGE_TYPE, ChatMessage, Conversation, SuggestedReply
from dental_plans.models import DentalPlan
from patients.models import Patient
from tests.test_card_reading import _synthetic_card

pytestmark = pytest.mark.django_db

INGEST_URL = "/internal/messages/ingest/"
MESSAGING_IMAGE_URL = "http://messaging.test/messages/image"
S3_ENDPOINT, BUCKET = "http://garage.test:3900", "agendaodonto-card-photos"
JID, PHONE = "5511999999999@s.whatsapp.net", "+5511999999999"
SECRETS = ("MARIA EXEMPLO", "Maria Exemplo", "012345678901", "0123 4567 8901")
CARD_ANSWER = {
    "is_card": True,
    "plan": "Plano Teste",
    "plan_text_read": "PLANO TESTE",
    "card_number": "012345678901",
    "beneficiary_name": "Maria Exemplo",
    "birth_date": "01/02/1990",
    "expiry": "03/2027",
    "product": "Odonto Básico",
    "sex_guess": "F",
}

CARD_PNG = _synthetic_card()
Status = CardRead.Status


@pytest.fixture
def s3(settings, monkeypatch):
    monkeypatch.setenv("MOTO_S3_CUSTOM_ENDPOINTS", S3_ENDPOINT)
    settings.CARD_PHOTOS_S3_ENDPOINT, settings.CARD_PHOTOS_S3_BUCKET = S3_ENDPOINT, BUCKET
    settings.CARD_PHOTOS_S3_ACCESS_KEY_ID, settings.CARD_PHOTOS_S3_SECRET_ACCESS_KEY = "k", "s"
    with mock_aws():
        client = boto3.client(
            "s3", endpoint_url=S3_ENDPOINT, region_name="us-east-1", aws_access_key_id="k", aws_secret_access_key="s"
        )
        client.create_bucket(Bucket=BUCKET)
        yield client


def _stored_keys(s3) -> list[str]:
    return [item["Key"] for item in s3.list_objects_v2(Bucket=BUCKET).get("Contents", [])]


@pytest.fixture
def ai(settings, monkeypatch, s3):
    """Real OpenAI SDK over a mock transport. Each call records the photo keys already in S3."""
    settings.AI_BASE_URL, settings.AI_API_KEY = "http://ai.test/v1", "k"
    settings.AI_MODEL, settings.AI_MODEL_VISION = "m", "vl"
    calls: list[dict[str, object]] = []
    state: dict[str, Callable[[], httpx2.Response]] = {}

    def handler(request: httpx2.Request) -> httpx2.Response:
        calls.append(
            {"body": json.loads(request.content), "stored": _stored_keys(s3), "priority": request.headers["X-Priority"]}
        )
        return state["respond"]()

    real_client = openai.OpenAI

    def client(*, base_url: str, api_key: str, max_retries: int) -> openai.OpenAI:
        http_client = httpx2.Client(transport=httpx2.MockTransport(handler))
        return real_client(base_url=base_url, api_key=api_key, max_retries=max_retries, http_client=http_client)

    monkeypatch.setattr(openai, "OpenAI", client)

    def reply(answer: dict[str, object] | None = None, status: int = 200) -> None:
        message = {"role": "assistant", "content": json.dumps({**CARD_ANSWER, **(answer or {})})}
        choices = [{"index": 0, "finish_reason": "stop", "message": message}]
        body = {"id": "x", "object": "chat.completion", "created": 0, "model": "vl", "choices": choices}
        state["respond"] = lambda: httpx2.Response(status, json=body if status == 200 else {"error": "busy"})

    reply()
    return calls, reply


@pytest.fixture
def messaging():
    with responses.RequestsMock(assert_all_requests_are_fired=False) as rsps:
        rsps.post(MESSAGING_IMAGE_URL, body=CARD_PNG, headers={"Content-Type": "image/png"})
        yield rsps


@pytest.fixture
def eager_celery():
    celery_app.conf.task_always_eager = True
    try:
        yield
    finally:
        celery_app.conf.task_always_eager = False


def _image(external_id: str = "IMG_1", **kwargs: object) -> ChatMessage:
    conv, _ = Conversation.objects.get_or_create(remote_jid=JID, defaults={"phone": PHONE})
    fields: dict[str, object] = {
        "conversation": conv,
        "external_id": external_id,
        "from_me": False,
        "type": IMAGE_MESSAGE_TYPE,
        "source": ChatMessage.Source.LIVE,
        "timestamp": datetime(2026, 12, 6, 12, 0, tzinfo=UTC),
    }
    return ChatMessage.objects.create(**{**fields, **kwargs})


def _run(message: ChatMessage, priority: str = "low") -> str | None:
    return card_tasks.read_insurance_card.apply(args=(message.id, priority)).get()


def _payload(external_id: str, **overrides: object) -> dict[str, object]:
    base = {"remoteJid": JID, "externalId": external_id, "fromMe": False, "type": IMAGE_MESSAGE_TYPE}
    return {**base, "timestamp": "2026-12-06T12:00:00Z", "source": "live", **overrides}


def test_ingest_queues_only_live_incoming_images_in_unmuted_one_to_one_chats(
    client, with_service_token, monkeypatch, django_capture_on_commit_callbacks, ai, settings
):
    assert celery_app.amqp.router.route({}, "cards.tasks.read_insurance_card")["queue"].name == "ai"
    queued: list[int] = []
    monkeypatch.setattr(
        card_tasks.read_insurance_card, "delay", lambda message_id, _priority: queued.append(message_id)
    )
    muted = Conversation.objects.create(remote_jid="5511977777777@s.whatsapp.net", phone="+5511977777777", muted=True)

    def ingest(*messages: dict[str, object]) -> None:
        with django_capture_on_commit_callbacks(execute=True):
            response = client.post(
                INGEST_URL, {"messages": list(messages)}, content_type="application/json", headers=with_service_token
            )
        assert response.status_code == 200

    ingest(
        _payload("LIVE_IN"),
        _payload("UNKNOWN_NUMBER", remoteJid="5511955555555@s.whatsapp.net"),
        _payload("LIVE_OUT", fromMe=True),
        _payload("HIST_IN", source="history"),
        _payload("STICKER", type="stickerMessage"),
        _payload("MUTED_IN", remoteJid=muted.remote_jid),
        _payload("GROUP_IN", remoteJid="120363000000000000@g.us"),
        _payload("LATE_TYPE", type=""),
    )
    ids = dict(ChatMessage.objects.values_list("external_id", "id"))
    assert sorted(queued) == sorted([ids["LIVE_IN"], ids["UNKNOWN_NUMBER"]])

    # First live delivery of a history image, or a late image type, queues once; repeats do not.
    for _ in range(2):
        ingest(_payload("HIST_IN"), _payload("LATE_TYPE"), _payload("LIVE_IN"))
    assert queued[2:] == [ids["HIST_IN"], ids["LATE_TYPE"]]

    settings.AI_MODEL = settings.AI_MODEL_VISION = ""  # AI on for other features, but no vision model
    ingest(_payload("NO_VISION"))
    settings.AI_BASE_URL = ""
    ingest(_payload("AI_OFF"))
    assert len(queued) == 4


def test_card_is_stored_before_the_ai_call_and_saved_pending_with_match(ai, messaging, eager_celery, caplog):
    caplog.set_level(logging.DEBUG)
    calls, _ = ai
    plan = DentalPlan.objects.create(name="Plano Teste")
    patient = Patient.objects.create(name="Maria Exemplo", phone="+5511888888888", card_number="0123.4567.8901")
    message = _image()
    key = f"card-photos/{message.id}"

    assert _run(message) == CardRead.Status.PENDING

    assert [call["stored"] for call in calls] == [[key]]
    body = calls[0]["body"]
    assert body["response_format"]["json_schema"]["schema"]["properties"]["plan"]["enum"] == ["Plano Teste", "outra"]
    assert json.loads(messaging.calls[0].request.body) == {"remoteJid": JID, "id": "IMG_1", "fromMe": False}
    read = CardRead.objects.get(message=message)
    assert (read.status, read.match_kind, read.patient, read.dental_plan) == ("pending", "card_number", patient, plan)
    saved = (read.card_number, read.beneficiary_name, read.photo_key, read.attempts)
    assert saved == ("012345678901", "Maria Exemplo", key, 1)
    assert all(secret not in caplog.text for secret in SECRETS)

    # Idempotent: a finished read is never redone.
    assert _run(message, "high") == "skipped"
    assert len(calls) == 1


def test_not_a_card_deletes_the_photo_and_leaves_no_row(ai, messaging, eager_celery, s3):
    _, reply = ai
    reply({"is_card": False})
    message = _image()

    assert _run(message) == "not_a_card"

    assert not CardRead.objects.exists()
    assert _stored_keys(s3) == []


def test_busy_ai_retries_then_fails_keeping_the_photo_and_a_retry_reuses_it(ai, messaging, eager_celery, s3):
    calls, reply = ai
    reply(status=503)
    message = _image()

    assert _run(message) == CardRead.Status.FAILED

    assert (len(calls), len(messaging.calls)) == (AI_TASK_MAX_RETRIES + 1, 1)
    read = CardRead.objects.get(message=message)
    failed = (read.status, read.photo_key, read.error, read.attempts)
    assert failed == ("failed", f"card-photos/{message.id}", "AIUnavailableError", 1)
    assert _stored_keys(s3) == [read.photo_key]

    # "Tentar novamente": high priority reruns a failed read from the stored photo, without downloading again.
    reply()
    assert _run(message, "high") == CardRead.Status.PENDING
    read.refresh_from_db()
    assert (read.status, read.match_kind, read.error, read.attempts) == ("pending", "new", "", 2)
    assert len(messaging.calls) == 1


def test_a_read_cut_off_mid_run_goes_back_on_the_queue():
    # A killed worker (OOM, release restart) leaves the task unacknowledged, so the broker hands it out again.
    task = card_tasks.read_insurance_card
    assert (task.acks_late, task.reject_on_worker_lost) == (True, True)


def test_a_read_cut_off_too_often_fails_with_its_photo_instead_of_blocking_the_queue(ai, messaging, eager_celery, s3):
    calls, _ = ai
    message = _image()
    key = f"card-photos/{message.id}"
    s3.put_object(Bucket=BUCKET, Key=key, Body=CARD_PNG, ContentType="image/png")
    cache.set(card_tasks.unfinished_runs_key(message.id), card_tasks.MAX_UNFINISHED_RUNS)  # each one killed

    assert _run(message) == CardRead.Status.FAILED

    read = CardRead.objects.get(message=message)
    assert (read.status, read.photo_key, read.error, read.attempts) == ("failed", key, "WorkerLost", 1)
    assert calls == []
    assert cache.get(card_tasks.unfinished_runs_key(message.id)) is None  # Tentar novamente starts fresh


def test_a_finished_read_forgets_its_runs(ai, messaging, eager_celery):
    message = _image()
    cache.set(card_tasks.unfinished_runs_key(message.id), card_tasks.MAX_UNFINISHED_RUNS - 1)

    assert _run(message) == CardRead.Status.PENDING

    assert cache.get(card_tasks.unfinished_runs_key(message.id)) is None


@pytest.mark.parametrize(("ai_status", "ends"), [(200, "pending"), (503, "failed")])
def test_tentar_novamente_runs_the_read_at_high_priority_and_leaves_the_reading_state(
    api, ai, messaging, eager_celery, s3, django_capture_on_commit_callbacks, ai_status, ends
):
    calls, reply = ai
    message = _image()
    failed = CardRead.objects.create(message=message, status=Status.FAILED, photo_key=f"card-photos/{message.id}")
    s3.put_object(Bucket=BUCKET, Key=failed.photo_key, Body=CARD_PNG, ContentType="image/png")
    reply(status=ai_status)

    with django_capture_on_commit_callbacks(execute=True):
        assert api.post(f"/api/card-reads/{failed.id}/retry/", {}).status_code == 202

    failed.refresh_from_db()
    assert (failed.status, failed.retrying) == (ends, False)
    reads = [call for call in calls if "image_url" in json.dumps(call["body"]["messages"])]
    assert [call["priority"] for call in reads] == ["high"]  # one attempt, no backoff (a pending read also drafts)
    assert len(messaging.calls) == 0  # the stored photo, not a new download
    awaiting = api.get("/api/conversations/summary/").json()["awaiting_reply_count"]
    assert awaiting == (1 if ends == "pending" else 0)


def test_messaging_down_fails_without_photo_and_not_a_live_image_stops(ai, eager_celery, s3):
    calls, _ = ai
    with responses.RequestsMock() as rsps:
        rsps.post(MESSAGING_IMAGE_URL, status=502, body="download failed")
        down = _image("IMG_DOWN")
        assert _run(down) == CardRead.Status.FAILED
        assert len(rsps.calls) == AI_TASK_MAX_RETRIES + 1
    read = CardRead.objects.get(message=down)
    assert (read.photo_key, read.error) == ("", "MessagingUnavailable")

    with responses.RequestsMock() as rsps:
        rsps.post(MESSAGING_IMAGE_URL, status=422, json={"error": "not a live image"})
        assert _run(_image("IMG_GONE")) == "skipped"
    assert CardRead.objects.count() == 1
    assert calls == []
    assert _stored_keys(s3) == []


def test_photo_store_down_retries_then_fails_without_photo(ai, messaging, eager_celery, s3):
    s3.delete_bucket(Bucket=BUCKET)  # every get/put now fails with a botocore ClientError
    assert _run(_image()) == CardRead.Status.FAILED
    read = CardRead.objects.get()
    assert (read.photo_key, read.error, len(ai[0])) == ("", "NoSuchBucket", 0)


def test_a_failed_pending_save_leaves_no_row(monkeypatch):
    real_save = CardRead.save  # get_or_create inserts; the later save fails
    monkeypatch.setattr(CardRead, "save", lambda self, **kw: real_save(self, **kw) if kw else 1 / 0)
    with pytest.raises(ZeroDivisionError):
        card_tasks._save_pending(_image(), "k", CardReading(True, "outra", "", "", "", None, None, "", "", "m", 0))
    assert not CardRead.objects.exists()


def test_task_skips_ineligible_messages(ai, eager_celery):
    calls, _ = ai
    assert _run(_image("OUT", from_me=True)) == "skipped"
    assert _run(_image("STICKER", type="stickerMessage")) == "skipped"
    with pytest.raises(ValueError, match="live"):
        card_tasks.read_insurance_card.apply(args=(_image("HIST", source="history").id,), throw=True)
    assert calls == []
    assert not CardRead.objects.exists()


def test_cleanup_clears_photo_keys_past_retention(settings):
    for name in ("ENDPOINT", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY"):  # store off, even with CARD_PHOTOS_S3_* exported
        setattr(settings, f"CARD_PHOTOS_S3_{name}", "")
    old, recent = _image("OLD"), _image("RECENT")
    for message in (old, recent):
        CardRead.objects.create(message=message, photo_key=f"card-photos/{message.id}")
    CardRead.objects.filter(message=old).update(created_at=timezone.now() - timedelta(days=31))

    for _ in range(2):
        assert card_tasks.delete_expired_card_photos() == 0  # store off: keys are still cleared

    assert dict(CardRead.objects.values_list("message__external_id", "photo_key")) == {
        "OLD": "",
        "RECENT": f"card-photos/{recent.id}",
    }


@pytest.mark.parametrize(
    ("patient_values", "auto_saved"),
    [
        ({"card_number": "0123 4567-8901", "birth_date": date(1990, 2, 1)}, True),
        ({"card_number": "012345678900", "birth_date": date(1990, 2, 1)}, False),
        ({"card_number": "012345678901", "birth_date": date(1991, 2, 1)}, False),
        ({"card_number": "012345678901", "birth_date": date(1990, 2, 1), "dental_plan": None}, False),
    ],
)
def test_read_already_on_the_patient_is_saved_as_ja_cadastrado(ai, messaging, eager_celery, patient_values, auto_saved):
    plan = DentalPlan.objects.create(name="Plano Teste")
    values = {"name": "Maria Exemplo", "phone": PHONE, "sex": "F", "dental_plan": plan, **patient_values}
    patient = Patient.objects.create(**values)

    status = _run(_image())

    read = CardRead.objects.get()
    assert (status, read.status, read.auto_saved) == (
        (Status.SAVED, Status.SAVED, True) if auto_saved else (Status.PENDING, Status.PENDING, False)
    )
    assert read.patient == patient
    patient.refresh_from_db()
    assert patient.card_number == values["card_number"]  # never rewritten


def test_other_plan_read_is_never_ja_cadastrado_even_with_a_plan_named_outra(ai, messaging, eager_celery):
    _, reply = ai
    reply({"plan": "outra"})
    sentinel = DentalPlan.objects.create(name="outra")
    Patient.objects.create(
        name="Maria Exemplo",
        phone=PHONE,
        sex="F",
        dental_plan=sentinel,
        card_number="012345678901",
        birth_date=date(1990, 2, 1),
    )

    assert _run(_image()) == CardRead.Status.PENDING
    read = CardRead.objects.get()
    assert (read.plan_name, read.auto_saved) == ("outra", False)


def test_read_matching_one_of_a_tie_is_left_for_review(ai, messaging, eager_celery):
    plan = DentalPlan.objects.create(name="Plano Teste")
    for name in ("Maria Exemplo", "Maria Clara Exemplo"):
        Patient.objects.create(
            name=name, phone=PHONE, sex="F", dental_plan=plan, card_number="012345678901", birth_date=date(1990, 2, 1)
        )

    assert _run(_image()) == CardRead.Status.PENDING
    read = CardRead.objects.get()
    assert (read.match_kind, read.auto_saved) == ("tie", False)


def test_empty_card_number_and_birth_date_are_never_ja_cadastrado(ai, messaging, eager_celery):
    _, reply = ai
    reply({"card_number": "", "birth_date": ""})
    plan = DentalPlan.objects.create(name="Plano Teste")
    patient = Patient.objects.create(name="Maria Exemplo", phone=PHONE, sex="F", dental_plan=plan)

    assert _run(_image()) == CardRead.Status.PENDING

    read = CardRead.objects.get()
    assert (read.patient, read.card_number, read.birth_date, read.auto_saved) == (patient, "", None, False)


def test_a_card_on_the_latest_message_queues_a_draft_and_other_images_do_not(
    ai, messaging, eager_celery, monkeypatch, django_capture_on_commit_callbacks
):
    queued = MagicMock()
    monkeypatch.setattr(conversation_tasks.generate_suggested_reply, "apply_async", queued)
    _, reply = ai
    start = datetime(2026, 12, 6, 12, 0, tzinfo=UTC)

    reply({"is_card": False})
    with django_capture_on_commit_callbacks(execute=True):
        assert _run(_image("PHOTO", timestamp=start)) == "not_a_card"
    assert not SuggestedReply.objects.exists()

    reply()
    card = _image("CARD", timestamp=start + timedelta(minutes=1))
    with django_capture_on_commit_callbacks(execute=True):
        assert _run(card) == CardRead.Status.PENDING
    suggestion = SuggestedReply.objects.get()
    assert (suggestion.trigger_message, suggestion.status) == (card, SuggestedReply.Status.PENDING)
    queued.assert_called_once_with(args=(suggestion.id, "low"), countdown=25, retry=False)

    # A card read that finishes after a newer message arrived does not draft.
    with django_capture_on_commit_callbacks(execute=True):
        assert _run(_image("OLDER_CARD", timestamp=start - timedelta(minutes=1))) == CardRead.Status.PENDING
    assert SuggestedReply.objects.count() == 1


def test_a_captioned_card_read_after_the_debounce_drafts_again_with_the_card(
    ai, messaging, eager_celery, monkeypatch, django_capture_on_commit_callbacks
):
    queued = MagicMock()
    monkeypatch.setattr(conversation_tasks.generate_suggested_reply, "apply_async", queued)
    card = _image("CAPTIONED", text="Boa tarde, segue a carteirinha")
    conversation_tasks.record_live_suggestion_message(card.conversation, card)  # what ingest does for the caption
    caption_attempt = SuggestedReply.objects.get()

    with django_capture_on_commit_callbacks(execute=True):
        assert _run(card) == CardRead.Status.PENDING

    caption_attempt.refresh_from_db()
    card_attempt = SuggestedReply.objects.exclude(pk=caption_attempt.pk).get()
    assert (caption_attempt.status, card_attempt.status) == (SuggestedReply.Status.SUPERSEDED, "pending")
    assert card_attempt.trigger_message == card
    assert queued.call_args.kwargs["args"] == (card_attempt.id, "low")


def test_a_finished_card_read_keeps_the_draft_the_dentist_asked_for(
    ai, messaging, eager_celery, monkeypatch, django_capture_on_commit_callbacks
):
    monkeypatch.setattr(conversation_tasks.generate_suggested_reply, "apply_async", MagicMock())
    card = _image("UNCAPTIONED")
    requested = conversation_tasks.request_suggested_reply(card.conversation, steering_hint="Agradeça a carteirinha")
    SuggestedReply.objects.filter(pk=requested.pk).update(status=SuggestedReply.Status.READY, draft_text="Obrigada!")

    with django_capture_on_commit_callbacks(execute=True):
        assert _run(card) == CardRead.Status.PENDING

    assert list(SuggestedReply.objects.values_list("pk", "status")) == [(requested.pk, SuggestedReply.Status.READY)]
