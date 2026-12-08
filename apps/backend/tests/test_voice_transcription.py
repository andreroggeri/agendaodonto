import json
import logging
from datetime import UTC, datetime
from unittest.mock import MagicMock

import pytest
import requests
import responses
from celery.app.task import Context
from celery.exceptions import OperationalError, Reject

from ai import whisper
from ai.client import AIDisabledError, AIError, AIUnavailableError
from ai.tasks import AI_TASK_MAX_RETRIES
from config.celery import app as celery_app
from conversations import tasks as conv_tasks
from conversations.models import AUDIO_MESSAGE_TYPE, ChatMessage, Conversation
from core import messaging
from core.messaging import MessagingError, MessagingUnavailable

pytestmark = pytest.mark.django_db

INGEST_URL, CONV_URL = "/internal/messages/ingest/", "/api/conversations/"
MESSAGING_URL, WHISPER_BASE = "http://messaging.test", "http://whisper.internal/v1"
JID_MARIA = "5511999999999@s.whatsapp.net"
SECRET_TRANSCRIPT = "Oi doutora, preciso remarcar minha consulta de quinta-feira."
FAKE_AUDIO = b"OggS-fake-voice-note-bytes"


def _audio_payload(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {
        "remoteJid": JID_MARIA,
        "externalId": "AUD_1",
        "fromMe": False,
        "type": AUDIO_MESSAGE_TYPE,
        "timestamp": "2026-12-06T12:00:00Z",
        "source": "live",
    }
    return {**base, **overrides}


def _make_audio(conv: Conversation, external_id: str = "AUD_1", **kwargs: object) -> ChatMessage:
    base: dict[str, object] = {
        "conversation": conv,
        "external_id": external_id,
        "from_me": False,
        "type": AUDIO_MESSAGE_TYPE,
        "transcript_status": ChatMessage.TranscriptStatus.PENDING,
        "source": ChatMessage.Source.LIVE,
        "timestamp": datetime(2026, 12, 6, 12, 0, tzinfo=UTC),
    }
    return ChatMessage.objects.create(**{**base, **kwargs})


@pytest.fixture
def mocked_http():
    with responses.RequestsMock() as rsps:
        yield rsps


@pytest.fixture
def eager_celery():
    celery_app.conf.task_always_eager = True
    try:
        yield
    finally:
        celery_app.conf.task_always_eager = False


def test_ingest_live_audio_queues_and_guards_history_muted_outbound(
    client, with_service_token, monkeypatch, django_capture_on_commit_callbacks
):
    assert celery_app.amqp.router.route({}, "conversations.tasks.transcribe_voice_note")["queue"].name == "ai"
    queued: list[int] = []
    monkeypatch.setattr(conv_tasks.transcribe_voice_note, "delay", queued.append)
    muted = Conversation.objects.create(remote_jid="5511977777777@s.whatsapp.net", phone="+5511977777777", muted=True)
    batch = [
        _audio_payload(externalId="LIVE_IN"),
        _audio_payload(externalId="LIVE_OUT", fromMe=True),
        _audio_payload(externalId="HIST_IN", source="history"),
        _audio_payload(externalId="TEXT_IN", type="conversation", text="Oi"),
        _audio_payload(externalId="MUTED_IN", remoteJid=muted.remote_jid, phone=muted.phone),
    ]
    with django_capture_on_commit_callbacks(execute=True):
        assert (
            client.post(
                INGEST_URL, {"messages": batch}, content_type="application/json", headers=with_service_token
            ).status_code
            == 200
        )

    live_msg = ChatMessage.objects.get(external_id="LIVE_IN")
    assert (queued, live_msg.transcript_status) == ([live_msg.id], ChatMessage.TranscriptStatus.PENDING)
    for ext_id in ("LIVE_OUT", "HIST_IN", "TEXT_IN", "MUTED_IN"):
        assert ChatMessage.objects.get(external_id=ext_id).transcript_status == ""

    # First live delivery of audio stored from history queues it once; a repeated live delivery does not
    for _ in range(2):
        with django_capture_on_commit_callbacks(execute=True):
            client.post(
                INGEST_URL,
                {"messages": [_audio_payload(externalId="HIST_IN")]},
                content_type="application/json",
                headers=with_service_token,
            )
    hist_msg = ChatMessage.objects.get(external_id="HIST_IN")
    assert (queued, hist_msg.transcript_status) == ([live_msg.id, hist_msg.id], ChatMessage.TranscriptStatus.PENDING)


def test_live_audio_whose_type_arrives_later_is_queued_once(
    client, with_service_token, monkeypatch, django_capture_on_commit_callbacks
):
    queued: list[int] = []
    monkeypatch.setattr(conv_tasks.transcribe_voice_note, "delay", queued.append)
    deliveries = [_audio_payload(externalId="LATE_TYPE", type=""), _audio_payload(externalId="LATE_TYPE")]
    for payload in [*deliveries, deliveries[1]]:
        with django_capture_on_commit_callbacks(execute=True):
            client.post(
                INGEST_URL, {"messages": [payload]}, content_type="application/json", headers=with_service_token
            )
    msg = ChatMessage.objects.get(external_id="LATE_TYPE")
    assert (msg.type, msg.transcript_status, queued) == (
        AUDIO_MESSAGE_TYPE,
        ChatMessage.TranscriptStatus.PENDING,
        [msg.id],
    )


def test_fetch_audio_and_errors(mocked_http):
    mocked_http.post(
        f"{MESSAGING_URL}/messages/audio", body=FAKE_AUDIO, headers={"Content-Type": "audio/ogg; codecs=opus"}
    )
    assert messaging.fetch_audio(JID_MARIA, "AUD_1", from_me=False) == (FAKE_AUDIO, "audio/ogg")
    req = mocked_http.calls[0].request
    assert req.headers["Authorization"] == "Bearer test-messaging-token"
    assert json.loads(req.body) == {"remoteJid": JID_MARIA, "id": "AUD_1", "fromMe": False}

    for kwargs, exc_cls in (
        ({"status": 503, "body": "err"}, MessagingUnavailable),
        ({"body": requests.Timeout("timed out")}, MessagingUnavailable),
        ({"status": 404, "body": "err"}, MessagingError),
        ({"status": 200, "body": b""}, MessagingError),
    ):
        mocked_http.reset()
        mocked_http.post(f"{MESSAGING_URL}/messages/audio", **kwargs)
        with pytest.raises(exc_cls):
            messaging.fetch_audio(JID_MARIA, "AUD_1")


def test_whisper_url_resolution_and_error_mapping(settings, mocked_http, caplog):
    settings.AI_WHISPER_URL, settings.AI_BASE_URL, settings.AI_API_KEY = "", "", ""
    with pytest.raises(AIDisabledError):
        whisper.transcribe_audio(FAKE_AUDIO, "audio/ogg")

    settings.AI_BASE_URL, settings.AI_API_KEY = WHISPER_BASE, "secret-key"
    mocked_http.post(f"{WHISPER_BASE}/audio/transcriptions", json={"text": f"  {SECRET_TRANSCRIPT}  "})
    caplog.set_level(logging.INFO, logger="ai")
    assert whisper.transcribe_audio(FAKE_AUDIO, "audio/ogg; codecs=opus") == SECRET_TRANSCRIPT
    req = mocked_http.calls[0].request
    assert (req.headers["X-Priority"], req.headers["Authorization"]) == ("low", "Bearer secret-key")
    assert "ai.whisper_transcribe" in caplog.text
    assert "status=ok" in caplog.text
    assert SECRET_TRANSCRIPT not in caplog.text

    settings.AI_WHISPER_URL = "http://whisper.local:8080/inference"
    mocked_http.post("http://whisper.local:8080/inference", json={"text": "Ok"})
    assert whisper.transcribe_audio(FAKE_AUDIO, "audio/ogg") == "Ok"

    for resp_kwargs, expected_exc in (
        ({"status": 429, "body": "busy"}, AIUnavailableError),
        ({"status": 503, "body": "down"}, AIUnavailableError),
        ({"body": requests.Timeout("slow")}, AIUnavailableError),
        ({"body": requests.ConnectionError("refused")}, AIUnavailableError),
        ({"status": 400, "body": "bad"}, AIError),
        ({"status": 200, "body": "not-json"}, AIError),
        ({"status": 200, "json": {"wrong": 1}}, AIError),
    ):
        mocked_http.reset()
        mocked_http.post("http://whisper.local:8080/inference", **resp_kwargs)
        with pytest.raises(expected_exc):
            whisper.transcribe_audio(FAKE_AUDIO, "audio/ogg")


def test_task_happy_path_and_history_guard(settings, mocked_http, monkeypatch, caplog, eager_celery):
    settings.AI_WHISPER_URL, settings.AI_API_KEY = WHISPER_BASE, ""
    conv = Conversation.objects.create(remote_jid=JID_MARIA, phone="+5511999999999")
    live_msg = _make_audio(conv, "AUD_OK")
    hist_msg = _make_audio(conv, "AUD_HIST", source=ChatMessage.Source.HISTORY, transcript_status="")
    hook = MagicMock()
    monkeypatch.setattr(conv_tasks, "on_voice_note_transcribed", hook)

    mocked_http.post(f"{MESSAGING_URL}/messages/audio", body=FAKE_AUDIO, headers={"Content-Type": "audio/ogg"})
    mocked_http.post(f"{WHISPER_BASE}/audio/transcriptions", json={"text": SECRET_TRANSCRIPT})

    caplog.set_level(logging.INFO)
    assert conv_tasks.transcribe_voice_note.apply(args=(live_msg.id,)).get() == ChatMessage.TranscriptStatus.DONE
    with pytest.raises(ValueError, match="live"):
        conv_tasks.transcribe_voice_note.apply(args=(hist_msg.id,), throw=True)

    live_msg.refresh_from_db()
    assert (live_msg.transcript, live_msg.transcript_status) == (SECRET_TRANSCRIPT, ChatMessage.TranscriptStatus.DONE)
    hook.assert_called_once_with(conv.id, live_msg.id)
    assert SECRET_TRANSCRIPT not in caplog.text


@pytest.mark.parametrize(
    ("whisper_url", "fetch_exc", "whisper_exc", "expected_calls"),
    [
        (WHISPER_BASE, None, AIUnavailableError("busy"), AI_TASK_MAX_RETRIES + 1),
        (WHISPER_BASE, MessagingUnavailable("down"), None, AI_TASK_MAX_RETRIES + 1),
        ("", None, None, 0),
        (WHISPER_BASE, None, AIError("bad"), 1),
        (WHISPER_BASE, MessagingError("404"), None, 1),
    ],
)
def test_task_failure_paths_mark_failed(
    settings, monkeypatch, eager_celery, whisper_url, fetch_exc, whisper_exc, expected_calls
):
    settings.AI_WHISPER_URL, settings.AI_BASE_URL = whisper_url, ""
    conv = Conversation.objects.create(remote_jid=JID_MARIA, phone="+5511999999999")
    msg = _make_audio(conv, "AUD_FAIL")
    fetch_mock = MagicMock(return_value=(FAKE_AUDIO, "audio/ogg"), side_effect=fetch_exc)
    monkeypatch.setattr(conv_tasks, "fetch_audio", fetch_mock)
    monkeypatch.setattr(conv_tasks, "transcribe_audio", MagicMock(return_value="ok", side_effect=whisper_exc))

    assert conv_tasks.transcribe_voice_note.apply(args=(msg.id,)).get() is None
    msg.refresh_from_db()
    assert (msg.transcript, msg.transcript_status) == ("", ChatMessage.TranscriptStatus.FAILED)
    assert fetch_mock.call_count == expected_calls


def test_retry_endpoint_and_skip_reconciliation(
    client, api, with_service_token, monkeypatch, django_capture_on_commit_callbacks, eager_celery
):
    conv = Conversation.objects.create(remote_jid=JID_MARIA, phone="+5511999999999")
    muted = Conversation.objects.create(remote_jid="5511988888888@s.whatsapp.net", phone="+5511988888888", muted=True)
    live_audio = _make_audio(conv, "AUD_RETRY", transcript_status=ChatMessage.TranscriptStatus.FAILED)
    hist_audio = _make_audio(conv, "AUD_HIST", source=ChatMessage.Source.HISTORY, transcript_status="")
    text_msg = _make_audio(conv, "TXT_1", type="conversation", text="Oi", transcript_status="")
    done_audio = _make_audio(conv, "AUD_DONE", transcript="Já transcrito")
    muted_audio = _make_audio(muted, "AUD_MUTED")

    url = f"{CONV_URL}{conv.id}/messages/{live_audio.id}/transcribe/"
    assert client.post(url).status_code == 401
    assert client.post(url, headers=with_service_token).status_code == 401

    queued: list[int] = []
    monkeypatch.setattr(conv_tasks.transcribe_voice_note, "delay", queued.append)
    with django_capture_on_commit_callbacks(execute=True):
        ok = api.post(url, {})
    assert (ok.status_code, ok.json()["transcript_status"], queued) == (202, "pending", [live_audio.id])
    with django_capture_on_commit_callbacks(execute=True):
        again = api.post(url, {})
    assert (again.status_code, again.json()["transcript_status"], queued) == (202, "pending", [live_audio.id])
    outgoing = _make_audio(conv, "AUD_OUT", from_me=True, transcript_status=ChatMessage.TranscriptStatus.FAILED)
    assert api.post(f"{CONV_URL}{conv.id}/messages/{outgoing.id}/transcribe/", {}).status_code == 400
    for c_id, m in ((conv.id, hist_audio), (conv.id, text_msg), (conv.id, done_audio), (muted.id, muted_audio)):
        assert api.post(f"{CONV_URL}{c_id}/messages/{m.id}/transcribe/", {}).status_code == 400
    assert api.post(f"{CONV_URL}{conv.id}/messages/{muted_audio.id}/transcribe/", {}).status_code == 404

    conv_tasks.transcribe_voice_note.apply(args=(done_audio.id,)).get()
    conv_tasks.transcribe_voice_note.apply(args=(muted_audio.id,)).get()
    done_audio.refresh_from_db()
    muted_audio.refresh_from_db()
    assert (done_audio.transcript_status, muted_audio.transcript_status) == (ChatMessage.TranscriptStatus.DONE, "")


def test_broker_failure_marks_failed_instead_of_pending(
    client, api, with_service_token, monkeypatch, django_capture_on_commit_callbacks
):
    def broker_down(_message_id: int) -> None:
        raise OperationalError("broker unreachable")

    monkeypatch.setattr(conv_tasks.transcribe_voice_note, "delay", broker_down)
    with django_capture_on_commit_callbacks(execute=True):
        resp = client.post(
            INGEST_URL, {"messages": [_audio_payload()]}, content_type="application/json", headers=with_service_token
        )
    assert resp.status_code == 200
    msg = ChatMessage.objects.get(external_id="AUD_1")
    assert msg.transcript_status == ChatMessage.TranscriptStatus.FAILED

    with django_capture_on_commit_callbacks(execute=True):
        retry = api.post(f"{CONV_URL}{msg.conversation_id}/messages/{msg.id}/transcribe/", {})
    msg.refresh_from_db()
    assert (retry.status_code, msg.transcript_status) == (202, ChatMessage.TranscriptStatus.FAILED)


def test_retry_publish_failure_marks_failed(settings, monkeypatch):
    settings.AI_WHISPER_URL = WHISPER_BASE
    conv = Conversation.objects.create(remote_jid=JID_MARIA, phone="+5511999999999")
    msg = _make_audio(conv, "AUD_RETRY_DOWN")
    monkeypatch.setattr(conv_tasks, "fetch_audio", MagicMock(side_effect=MessagingUnavailable("down")))
    task = conv_tasks.transcribe_voice_note
    broker_down = MagicMock(apply_async=MagicMock(side_effect=OperationalError("broker unreachable")))
    monkeypatch.setattr(task, "signature_from_request", MagicMock(return_value=broker_down))

    task.request_stack.push(Context(id="t-1", retries=0, called_directly=False, is_eager=False))
    try:
        with pytest.raises(Reject):
            task.run(msg.id)
    finally:
        task.request_stack.pop()
    msg.refresh_from_db()
    assert msg.transcript_status == ChatMessage.TranscriptStatus.FAILED


def test_late_failure_does_not_overwrite_done():
    conv = Conversation.objects.create(remote_jid=JID_MARIA, phone="+5511999999999")
    msg = _make_audio(conv, "AUD_RACE")
    stale = ChatMessage.objects.get(pk=msg.pk)
    ChatMessage.objects.filter(pk=msg.pk).update(
        transcript="feito", transcript_status=ChatMessage.TranscriptStatus.DONE
    )

    conv_tasks._set_status(stale, ChatMessage.TranscriptStatus.FAILED)
    msg.refresh_from_db()
    assert msg.transcript_status == ChatMessage.TranscriptStatus.DONE
