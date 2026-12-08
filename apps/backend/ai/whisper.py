"""Local whisper.cpp transcription client (OpenAI-compatible multipart endpoint).

Logs metadata only (status, latency_ms, bytes, mimetype, error_code) — never audio bytes or text.
"""

import logging
import time

import requests
from django.conf import settings

from .client import AIDisabledError, AIError, AIPriority, AIUnavailableError

WHISPER_TIMEOUT = (4, 75)
DEFAULT_MIMETYPE = "audio/ogg"
logger = logging.getLogger("ai")


def resolve_whisper_url() -> str:
    if whisper_url := settings.AI_WHISPER_URL.strip().rstrip("/"):
        return (
            whisper_url
            if whisper_url.endswith(("/transcriptions", "/inference"))
            else f"{whisper_url}/audio/transcriptions"
        )
    if base_url := settings.AI_BASE_URL.strip().rstrip("/"):
        return f"{base_url}/audio/transcriptions"
    raise AIDisabledError("Whisper is disabled: neither AI_WHISPER_URL nor AI_BASE_URL is configured.")


def _log(level: int, status: str, ms: int, size: int, mime: str, err: str | None = None) -> None:
    extra = {"status": status, "error_code": err, "latency_ms": ms, "bytes": size, "mimetype": mime}
    logger.log(level, "ai.whisper_transcribe " + " ".join(f"{k}=%({k})s" for k in extra), extra, extra=extra)


def _check_status(response: requests.Response, latency_ms: int, size_bytes: int, mimetype: str) -> None:
    code = response.status_code
    if code == 200:
        return
    err_code = f"http_{code}"
    if code == 429:
        _log(logging.WARNING, "rate_limited", latency_ms, size_bytes, mimetype, err_code)
        raise AIUnavailableError("Whisper busy (HTTP 429).")
    if code >= 500:
        _log(logging.WARNING, "unavailable", latency_ms, size_bytes, mimetype, err_code)
        raise AIUnavailableError(f"Whisper unavailable (HTTP {code}).")
    _log(logging.WARNING, "error", latency_ms, size_bytes, mimetype, err_code)
    raise AIError(f"Whisper rejected request (HTTP {code}).")


def _parse_transcript(response: requests.Response, latency_ms: int, size_bytes: int, mimetype: str) -> str:
    try:
        payload = response.json()
    except ValueError:
        _log(logging.WARNING, "malformed_response", latency_ms, size_bytes, mimetype, "invalid_json")
        raise AIError("Whisper returned non-JSON response.") from None
    text = payload.get("text") if isinstance(payload, dict) else None
    if not isinstance(text, str):
        _log(logging.WARNING, "malformed_response", latency_ms, size_bytes, mimetype, "missing_text")
        raise AIError("Whisper response missing 'text' field.")
    return text.strip()


def transcribe_audio(audio_bytes: bytes, mimetype: str, *, language: str = "pt") -> str:
    """Transcribe in-memory audio bytes via local whisper.cpp and return the transcript text."""
    url = resolve_whisper_url()
    clean_mime = (mimetype or DEFAULT_MIMETYPE).split(";", 1)[0].strip() or DEFAULT_MIMETYPE
    headers = {"X-Priority": AIPriority.LOW.value}
    if api_key := settings.AI_API_KEY.strip():
        headers["Authorization"] = f"Bearer {api_key}"
    model = settings.AI_MODEL_WHISPER.strip() or "whisper-1"
    size_bytes, started = len(audio_bytes), time.monotonic()
    try:
        response = requests.post(
            url,
            files={"file": ("voice.ogg", audio_bytes, clean_mime)},
            data={"language": language, "model": model},
            headers=headers,
            timeout=WHISPER_TIMEOUT,
        )
    except requests.RequestException as exc:
        latency_ms = int((time.monotonic() - started) * 1000)
        kind = "timeout" if isinstance(exc, requests.Timeout) else "connection_error"
        _log(logging.WARNING, kind, latency_ms, size_bytes, clean_mime, kind)
        raise AIUnavailableError(f"Whisper request failed ({kind}).") from None

    latency_ms = int((time.monotonic() - started) * 1000)
    _check_status(response, latency_ms, size_bytes, clean_mime)
    transcript = _parse_transcript(response, latency_ms, size_bytes, clean_mime)
    _log(logging.INFO, "ok", latency_ms, size_bytes, clean_mime)
    return transcript
