import json
import logging

import pytest
import requests
import responses

from ai import whisper
from ai.client import AIDisabledError, AIError, AIUnavailableError
from core import messaging
from core.messaging import MessagingError, MessagingUnavailable

MESSAGING_URL, WHISPER_BASE = "http://messaging.test", "http://whisper.internal/v1"
JID_MARIA = "5511999999999@s.whatsapp.net"
SECRET_TRANSCRIPT = "Oi doutora, preciso remarcar minha consulta de quinta-feira."
FAKE_AUDIO = b"OggS-fake-voice-note-bytes"


@pytest.fixture
def mocked_http():
    with responses.RequestsMock() as rsps:
        yield rsps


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
