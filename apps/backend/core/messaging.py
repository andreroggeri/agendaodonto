"""HTTP client for the messaging service (apps/messaging).

Messaging checks `Authorization: Bearer <MESSAGING_TOKEN>` on every call.

Errors:
- `MessagingUnavailable`: worth retrying later. Network errors, timeouts, 5xx, and a send
  for the same reference that is still running (409).
- `MessagingSendTimedOut` (a `MessagingUnavailable`): no answer to a send in time. Messaging may
  have sent it, so retry only with the same reference (messaging dedupes by reference).
- `MessagingMaybeSent`: the send timed out on messaging's side (504). Final: messaging
  will not send that reference again, and the message may already have been delivered.
- `MessagingError` (the base class): retrying won't help, e.g. a bad token (401) or a
  request messaging rejects (400).
"""

from dataclasses import dataclass
from enum import StrEnum
from typing import Literal, TypedDict, cast

import requests
from django.conf import settings

# (connect, read) in seconds. Messaging gives up on a send after 20 s, so wait a bit longer.
SEND_TIMEOUT = (5, 25)
SESSION_TIMEOUT = (5, 10)


class MessagingError(Exception):
    """Messaging refused the call or answered something unexpected. Retrying won't help."""


class MessagingUnavailable(MessagingError):
    """Messaging could not be reached or failed for now. Retry later."""


class MessagingSendTimedOut(MessagingUnavailable):
    """No answer to a send in time; it may have gone out. Safe to retry only with the same reference."""


class MessagingMaybeSent(MessagingError):
    """The send timed out; the message may have been delivered. Do not retry."""


class SendStatus(StrEnum):
    SENT = "sent"
    NO_WHATSAPP = "no_whatsapp"


@dataclass(frozen=True)
class SendResult:
    status: SendStatus
    # WhatsApp message id, only when sent.
    message_id: str | None = None


class SessionStatus(TypedDict):
    state: Literal["connecting", "qr", "connected"]
    phone: str | None


def _call(
    method: str,
    path: str,
    *,
    timeout: tuple[int, int],
    json: dict[str, str | bool] | None = None,
    maybe_sent_on_504: bool = False,
) -> requests.Response:
    try:
        response = requests.request(
            method,
            f"{settings.MESSAGING_URL}{path}",
            json=json,
            headers={"Authorization": f"Bearer {settings.MESSAGING_TOKEN}"},
            timeout=timeout,
        )
    except requests.ReadTimeout as exc:
        if maybe_sent_on_504:
            raise MessagingSendTimedOut(f"{method} {path}: {exc}") from exc
        raise MessagingUnavailable(f"{method} {path}: {exc}") from exc
    except requests.RequestException as exc:
        raise MessagingUnavailable(f"{method} {path}: {exc}") from exc
    if maybe_sent_on_504 and response.status_code == 504:
        raise MessagingMaybeSent(f"{method} {path}: send timed out, the message may have been delivered")
    if response.status_code >= 500:
        raise MessagingUnavailable(f"{method} {path}: {response.status_code} {response.text[:200]}")
    return response


def _body(response: requests.Response) -> dict[str, object]:
    try:
        return response.json()
    except ValueError as exc:
        raise MessagingError(f"{response.request.method} {response.request.path_url}: body is not JSON") from exc


def _ok(response: requests.Response) -> dict[str, object]:
    if response.status_code != 200:
        raise MessagingError(
            f"{response.request.method} {response.request.path_url}: {response.status_code} {response.text[:200]}"
        )
    return _body(response)


def send_message(phone: str, text: str, reference: str) -> SendResult:
    """Send `text` to `phone` (E.164, e.g. "+5511999999999").

    `reference` identifies this send (e.g. "reminder-42"). Messaging sends each reference at
    most once and returns the first result for repeats, so retrying with the same one is safe.
    """
    response = _call(
        "POST",
        "/messages",
        timeout=SEND_TIMEOUT,
        json={"phone": phone, "message": text, "reference": reference},
        maybe_sent_on_504=True,
    )
    if response.status_code == 200:
        # cast: messaging's response shape, trusted, not checked here.
        return SendResult(SendStatus.SENT, cast(str | None, _body(response).get("messageId")))
    if response.status_code == 422:
        return SendResult(SendStatus.NO_WHATSAPP)
    if response.status_code == 409:
        raise MessagingUnavailable(f"POST /messages: reference {reference} is still being sent")
    raise MessagingError(f"POST /messages: {response.status_code} {response.text[:200]}")


def session_status() -> SessionStatus:
    """WhatsApp session state and the paired phone."""
    # cast: messaging's response shape, trusted, not checked here.
    return cast(SessionStatus, _ok(_call("GET", "/session/status", timeout=SESSION_TIMEOUT)))


def session_qr() -> str | None:
    """Current pairing QR code as a string, or None when there is none."""
    # cast: messaging's response shape, trusted, not checked here.
    return cast(str | None, _ok(_call("GET", "/session/qr", timeout=SESSION_TIMEOUT)).get("qr"))


def session_logout() -> None:
    """Unpair WhatsApp. Messaging then starts a new pairing."""
    _ok(_call("POST", "/session/logout", timeout=SESSION_TIMEOUT))


def _fetch_media(
    path: str, remote_jid: str, external_id: str, *, from_me: bool, default_type: str
) -> tuple[bytes, str]:
    """Fetch a stored live message's decrypted bytes and mimetype, in memory only. Never log the bytes."""
    response = _call(
        "POST",
        path,
        timeout=SEND_TIMEOUT,
        json={"remoteJid": remote_jid, "id": external_id, "fromMe": from_me},
    )
    if response.status_code != 200:
        raise MessagingError(f"POST {path}: {response.status_code} {response.text[:200]}")
    if not response.content:
        raise MessagingError(f"POST {path}: empty response")
    mimetype = response.headers.get("Content-Type", default_type).split(";", 1)[0].strip() or default_type
    return response.content, mimetype


def fetch_audio(remote_jid: str, external_id: str, *, from_me: bool = False) -> tuple[bytes, str]:
    """Bytes and mimetype of a stored live voice note (`audioMessage`)."""
    return _fetch_media("/messages/audio", remote_jid, external_id, from_me=from_me, default_type="audio/ogg")


def fetch_image(remote_jid: str, external_id: str, *, from_me: bool = False) -> tuple[bytes, str]:
    """Bytes and mimetype of a stored live image (`imageMessage`). Messaging refuses anything else (422)."""
    return _fetch_media("/messages/image", remote_jid, external_id, from_me=from_me, default_type="image/jpeg")
