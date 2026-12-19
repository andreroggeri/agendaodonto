import json

import pytest
import requests
import responses

from core import messaging
from core.messaging import (
    MessagingError,
    MessagingMaybeSent,
    MessagingSendTimedOut,
    MessagingUnavailable,
    SendResult,
    SendStatus,
)

URL = "http://messaging.test"
PHONE = "+5511999999999"


@pytest.fixture
def mocked():
    with responses.RequestsMock() as rsps:
        yield rsps


class TestSendMessage:
    def test_sent(self, mocked):
        mocked.post(f"{URL}/messages", status=200, json={"status": "sent", "messageId": "ABC123"})

        result = messaging.send_message(PHONE, "Olá", "reminder-1")

        assert result == SendResult(SendStatus.SENT, "ABC123")
        request = mocked.calls[0].request
        assert request.headers["Authorization"] == "Bearer test-messaging-token"
        assert json.loads(request.body) == {"phone": PHONE, "message": "Olá", "reference": "reminder-1"}

    def test_no_whatsapp(self, mocked):
        mocked.post(f"{URL}/messages", status=422, json={"status": "no_whatsapp"})

        assert messaging.send_message(PHONE, "Olá", "reminder-1") == SendResult(SendStatus.NO_WHATSAPP)

    @pytest.mark.parametrize(
        ("status", "body"),
        [
            (502, {"status": "failed", "reason": "send_error"}),
            (503, {"status": "failed", "reason": "not_connected"}),
            (500, {"error": "store_unavailable"}),
            (409, {"status": "in_progress"}),
        ],
    )
    def test_retryable_failures(self, mocked, status, body):
        mocked.post(f"{URL}/messages", status=status, json=body)

        with pytest.raises(MessagingUnavailable):
            messaging.send_message(PHONE, "Olá", "reminder-1")

    def test_timeout_on_messaging_side_may_have_sent(self, mocked):
        mocked.post(f"{URL}/messages", status=504, json={"status": "failed", "reason": "timeout"})

        with pytest.raises(MessagingMaybeSent):
            messaging.send_message(PHONE, "Olá", "reminder-1")

    @pytest.mark.parametrize("error", [requests.ConnectionError("refused"), requests.Timeout("read timed out")])
    def test_network_errors_are_retryable(self, mocked, error):
        mocked.post(f"{URL}/messages", body=error)

        with pytest.raises(MessagingUnavailable):
            messaging.send_message(PHONE, "Olá", "reminder-1")

    def test_read_timeout_on_send_may_have_sent_but_stays_retryable(self, mocked):
        mocked.post(f"{URL}/messages", body=requests.ReadTimeout("read timed out"))

        with pytest.raises(MessagingSendTimedOut) as excinfo:
            messaging.send_message(PHONE, "Olá", "reminder-1")
        assert isinstance(excinfo.value, MessagingUnavailable)

    @pytest.mark.parametrize(
        ("status", "body"),
        [(400, {"error": "invalid_request"}), (401, {"error": "unauthorized"})],
    )
    def test_other_failures_are_not_retryable(self, mocked, status, body):
        mocked.post(f"{URL}/messages", status=status, json=body)

        with pytest.raises(MessagingError) as excinfo:
            messaging.send_message(PHONE, "Olá", "reminder-1")
        assert not isinstance(excinfo.value, MessagingUnavailable)


class TestSession:
    def test_status(self, mocked):
        mocked.get(f"{URL}/session/status", json={"state": "connected", "phone": "5511999999999"})

        assert messaging.session_status() == {"state": "connected", "phone": "5511999999999"}
        assert mocked.calls[0].request.headers["Authorization"] == "Bearer test-messaging-token"

    @pytest.mark.parametrize("qr", ["2@abc", None])
    def test_qr(self, mocked, qr):
        mocked.get(f"{URL}/session/qr", json={"qr": qr})

        assert messaging.session_qr() == qr

    def test_logout(self, mocked):
        mocked.post(f"{URL}/session/logout", json={"status": "logged_out"})

        messaging.session_logout()

        assert len(mocked.calls) == 1

    def test_logout_failure_is_retryable(self, mocked):
        mocked.post(f"{URL}/session/logout", status=500, json={"error": "logout_failed"})

        with pytest.raises(MessagingUnavailable):
            messaging.session_logout()

    def test_unreachable(self, mocked):
        mocked.get(f"{URL}/session/status", body=requests.ConnectionError("refused"))

        with pytest.raises(MessagingUnavailable):
            messaging.session_status()

    def test_bad_token_is_not_retryable(self, mocked):
        mocked.get(f"{URL}/session/status", status=401, json={"error": "unauthorized"})

        with pytest.raises(MessagingError) as excinfo:
            messaging.session_status()
        assert not isinstance(excinfo.value, MessagingUnavailable)

    def test_non_json_body(self, mocked):
        mocked.get(f"{URL}/session/qr", body="<html>proxy error</html>", status=200)

        with pytest.raises(MessagingError):
            messaging.session_qr()


class TestFetchImage:
    def test_returns_bytes_and_mimetype(self, mocked):
        mocked.post(f"{URL}/messages/image", body=b"\xff\xd8fake-jpeg", headers={"Content-Type": "image/jpeg"})

        assert messaging.fetch_image("5511999999999@s.whatsapp.net", "IMG_1") == (b"\xff\xd8fake-jpeg", "image/jpeg")
        request = mocked.calls[0].request
        assert request.headers["Authorization"] == "Bearer test-messaging-token"
        assert json.loads(request.body) == {"remoteJid": "5511999999999@s.whatsapp.net", "id": "IMG_1", "fromMe": False}

    @pytest.mark.parametrize(
        ("kwargs", "exc_cls"),
        [
            ({"status": 422, "json": {"error": "not a live image"}}, MessagingError),
            ({"status": 200, "body": b""}, MessagingError),
            ({"status": 502, "body": "download failed"}, MessagingUnavailable),
            ({"body": requests.ConnectionError("refused")}, MessagingUnavailable),
        ],
    )
    def test_errors(self, mocked, kwargs, exc_cls):
        mocked.post(f"{URL}/messages/image", **kwargs)

        with pytest.raises(MessagingError) as excinfo:
            messaging.fetch_image("5511999999999@s.whatsapp.net", "IMG_1")
        assert excinfo.type is exc_cls
