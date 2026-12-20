"""Model-agnostic client for the internal OpenAI-compatible AI service.

Points strictly at ``AI_BASE_URL`` + ``AI_API_KEY`` with no cloud fallback; a slot may name its own
server with ``AI_BASE_URL_<SLOT>`` (e.g. replies on one server, vision on another). When ``AI_BASE_URL``
is blank, Django starts normally and AI calls raise ``AIDisabledError``. Logs and exceptions carry
metadata only (never prompts, Patient messages, photos, or completions).
"""

import logging
import time
from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum
from json import JSONDecodeError

import openai
from django.conf import settings
from openai.types import CreateEmbeddingResponse
from openai.types.chat import ChatCompletion, ChatCompletionMessageParam
from openai.types.chat.completion_create_params import ResponseFormat

CONNECT_TIMEOUT_SECONDS = 4.0
INTERACTIVE_READ_TIMEOUT_SECONDS = 30.0
BACKGROUND_READ_TIMEOUT_SECONDS = 75.0
WRITE_TIMEOUT_SECONDS = 15.0
POOL_TIMEOUT_SECONDS = 5.0

logger = logging.getLogger("ai")


class AIError(Exception):
    """Non-retryable AI error (e.g. 400/401/403/404 or malformed response)."""


class AIDisabledError(AIError):
    """AI_BASE_URL or the requested model slot is not configured."""


class AIUnavailableError(AIError):
    """Transient/busy AI failure (429, 5xx, timeout, connection error). Retry later."""


class ModelSlot(StrEnum):
    REPLIES = "replies"
    EXTRACTION = "extraction"
    VISION = "vision"
    ASSISTANT = "assistant"
    EMBEDDINGS = "embeddings"


class AIPriority(StrEnum):
    HIGH = "high"
    LOW = "low"


@dataclass(frozen=True)
class AICompletionResult:
    content: str
    model: str
    prompt_tokens: int | None
    completion_tokens: int | None
    latency_ms: int


@dataclass(frozen=True)
class AIEmbeddingResult:
    embedding: list[float]
    model: str
    prompt_tokens: int | None
    latency_ms: int


def is_enabled() -> bool:
    return bool(settings.AI_BASE_URL.strip())


def _require_base_url() -> str:
    base_url = settings.AI_BASE_URL.strip()
    if not base_url:
        raise AIDisabledError("AI is disabled: AI_BASE_URL is not configured.")
    return base_url


def _base_url_for(slot: ModelSlot) -> str:
    """The slot's own server when ``AI_BASE_URL_<SLOT>`` is set, else ``AI_BASE_URL``."""
    default = _require_base_url()
    return str(getattr(settings, f"AI_BASE_URL_{slot.name}", "")).strip().rstrip("/") or default


def resolve_model(slot: ModelSlot) -> str:
    """Resolve model name for ``slot``, falling back to ``AI_MODEL`` for chat slots."""
    _require_base_url()
    slot_model = str(getattr(settings, f"AI_MODEL_{slot.name}", "")).strip()
    model = slot_model if slot == ModelSlot.EMBEDDINGS else (slot_model or str(settings.AI_MODEL).strip())
    if not model:
        raise AIDisabledError(f"AI model is not configured for slot '{slot.value}'.")
    return model


def timeout_for(slot: ModelSlot, priority: AIPriority) -> openai.Timeout:
    """Bounded connect/read timeouts: 30s interactive text, 75s background or vision."""
    read = (
        BACKGROUND_READ_TIMEOUT_SECONDS
        if priority == AIPriority.LOW or slot == ModelSlot.VISION
        else INTERACTIVE_READ_TIMEOUT_SECONDS
    )
    return openai.Timeout(
        connect=CONNECT_TIMEOUT_SECONDS, read=read, write=WRITE_TIMEOUT_SECONDS, pool=POOL_TIMEOUT_SECONDS
    )


def _build_client(slot: ModelSlot) -> openai.OpenAI:
    base_url = _base_url_for(slot)
    # Local OpenAI-compatible servers may not require a key; the SDK rejects an empty string.
    api_key = settings.AI_API_KEY.strip() or "not-configured"
    return openai.OpenAI(base_url=base_url, api_key=api_key, max_retries=0)


def _log_call(
    level: int,
    slot: ModelSlot,
    model: str,
    priority: AIPriority,
    status: str,
    latency_ms: int,
    *,
    event: str = "ai.chat_completion",
    prompt_tokens: int | None = None,
    completion_tokens: int | None = None,
    error_code: str | None = None,
) -> None:
    extra: dict[str, object] = {
        "slot": slot.value,
        "model": model,
        "priority": priority.value,
        "status": status,
        "error_code": error_code,
        "latency_ms": latency_ms,
        "prompt_tokens": prompt_tokens,
    }
    if event == "ai.chat_completion":
        extra["completion_tokens"] = completion_tokens
    logger.log(
        level,
        f"{event} " + " ".join(f"{k}=%({k})s" for k in extra),
        extra,
        extra=extra,
    )


def _classify_sdk_error(exc: openai.OpenAIError, slot: ModelSlot) -> tuple[str, str, AIError]:
    name = slot.value
    if isinstance(exc, openai.APITimeoutError):
        return "timeout", "timeout", AIUnavailableError(f"AI request timed out for slot '{name}'.")
    if isinstance(exc, openai.APIConnectionError):
        return "connection_error", "connection_error", AIUnavailableError(f"AI unreachable for slot '{name}'.")
    if isinstance(exc, openai.APIStatusError):
        code, err_code = exc.status_code, f"http_{exc.status_code}"
        if code == 429:
            return "rate_limited", err_code, AIUnavailableError(f"AI busy (HTTP 429) for slot '{name}'.")
        if code >= 500:
            return "unavailable", err_code, AIUnavailableError(f"AI unavailable (HTTP {code}) for slot '{name}'.")
        return "error", err_code, AIError(f"AI rejected request (HTTP {code}) for slot '{name}'.")
    err_name = type(exc).__name__
    return "error", err_name, AIError(f"AI request failed ({err_name}) for slot '{name}'.")


def _malformed_response(slot: ModelSlot, model: str, priority: AIPriority, latency_ms: int) -> AIError:
    _log_call(logging.WARNING, slot, model, priority, "malformed_response", latency_ms, error_code="malformed_response")
    return AIError(f"AI returned a malformed response for slot '{slot.value}'.")


def _extract_result(
    response: ChatCompletion, slot: ModelSlot, model: str, priority: AIPriority, latency_ms: int
) -> AICompletionResult:
    # The SDK's non-strict parser can hand back a raw string (e.g. a proxy's HTML page on HTTP 200)
    # or a partially built model. Map any shape mismatch to AIError instead of leaking it.
    try:
        message = response.choices[0].message if response.choices else None
        content = message.content if message is not None else None
        raw_model = response.model
        # A missing or blank model falls back to the configured one; any other non-string is malformed.
        actual_model = (raw_model or model) if raw_model is None or isinstance(raw_model, str) else raw_model
        usage = response.usage
        pt = usage.prompt_tokens if usage is not None else None
        ct = usage.completion_tokens if usage is not None else None
        if content is not None and not isinstance(content, str):
            raise TypeError
        if not isinstance(actual_model, str) or any(n is not None and type(n) is not int for n in (pt, ct)):
            raise TypeError
    except (AttributeError, IndexError, KeyError, TypeError):
        raise _malformed_response(slot, model, priority, latency_ms) from None
    if content is None:
        _log_call(logging.WARNING, slot, model, priority, "empty_response", latency_ms, error_code="empty_response")
        raise AIError(f"AI returned an empty response for slot '{slot.value}'.")
    _log_call(logging.INFO, slot, actual_model, priority, "ok", latency_ms, prompt_tokens=pt, completion_tokens=ct)
    return AICompletionResult(content, actual_model, pt, ct, latency_ms)


def _reasoning_options(thinking: bool) -> dict[str, object] | None:
    if not thinking:
        # llama.cpp passes these to the chat template; Qwen templates skip the reasoning block.
        return {"chat_template_kwargs": {"enable_thinking": False}}
    budget = settings.AI_THINKING_BUDGET_TOKENS
    return {"thinking_budget_tokens": budget} if budget else None


def chat_completion(
    *,
    slot: ModelSlot,
    messages: Sequence[ChatCompletionMessageParam],
    priority: AIPriority,
    response_format: ResponseFormat | None = None,
    temperature: float | None = None,
    max_tokens: int | None = None,
    timeout: openai.Timeout | None = None,
    thinking: bool = True,
) -> AICompletionResult:
    """Run a non-streaming chat completion against the configured internal AI service."""
    model = resolve_model(slot)
    effective_timeout = timeout if timeout is not None else timeout_for(slot, priority)
    started = time.monotonic()
    try:
        with _build_client(slot) as client:
            response = client.chat.completions.create(
                model=model,
                messages=messages,
                response_format=response_format if response_format is not None else openai.omit,
                temperature=temperature if temperature is not None else openai.omit,
                max_tokens=max_tokens if max_tokens is not None else openai.omit,
                stream=False,
                extra_headers={"X-Priority": priority.value},
                extra_body=_reasoning_options(thinking),
                timeout=effective_timeout,
            )
    except openai.OpenAIError as exc:
        latency_ms = int((time.monotonic() - started) * 1000)
        status, error_code, mapped = _classify_sdk_error(exc, slot)
        _log_call(logging.WARNING, slot, model, priority, status, latency_ms, error_code=error_code)
        # Drop the SDK cause so raw response bodies cannot leak through chained tracebacks.
        raise mapped from None
    except (JSONDecodeError, UnicodeDecodeError):
        # The SDK parses a JSON-typed body without wrapping decode errors; their message holds the raw body.
        raise _malformed_response(slot, model, priority, int((time.monotonic() - started) * 1000)) from None
    return _extract_result(response, slot, model, priority, int((time.monotonic() - started) * 1000))


def _is_number(value: object) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _reject_embedding(model: str, priority: AIPriority, latency_ms: int, code: str) -> None:
    _log_call(
        logging.WARNING,
        ModelSlot.EMBEDDINGS,
        model,
        priority,
        code,
        latency_ms,
        event="ai.embeddings",
        error_code=code,
    )


def _extract_embedding(
    response: CreateEmbeddingResponse, model: str, priority: AIPriority, latency_ms: int
) -> AIEmbeddingResult:
    slot = ModelSlot.EMBEDDINGS
    # Like _extract_result: the SDK's non-strict parser can keep a wrong-shaped envelope
    # (e.g. data as a dict), so map any shape mismatch to AIError instead of leaking it.
    try:
        item = response.data[0] if response.data else None
        vector = item.embedding if item is not None else None
        actual_model = response.model or model
        pt = response.usage.prompt_tokens if response.usage is not None else None
    except (AttributeError, IndexError, KeyError, TypeError):
        _reject_embedding(model, priority, latency_ms, "malformed_response")
        raise AIError(f"AI returned a malformed response for slot '{slot.value}'.") from None
    if not vector:
        _reject_embedding(model, priority, latency_ms, "empty_response")
        raise AIError(f"AI returned an empty embedding for slot '{slot.value}'.")
    # A server that ignores encoding_format="float" sends a base64 string instead of numbers.
    if not isinstance(vector, list) or not all(_is_number(x) for x in vector):
        _reject_embedding(model, priority, latency_ms, "malformed_response")
        raise AIError(f"AI returned a malformed embedding for slot '{slot.value}'.")
    _log_call(
        logging.INFO,
        slot,
        actual_model,
        priority,
        "ok",
        latency_ms,
        event="ai.embeddings",
        prompt_tokens=pt,
    )
    return AIEmbeddingResult(list(vector), actual_model, pt, latency_ms)


def create_embedding(
    text: str,
    *,
    priority: AIPriority,
    timeout: openai.Timeout | None = None,
) -> AIEmbeddingResult:
    """Generate a vector embedding for ``text`` using the configured embeddings model."""
    slot = ModelSlot.EMBEDDINGS
    model = resolve_model(slot)
    effective_timeout = timeout if timeout is not None else timeout_for(slot, priority)
    started = time.monotonic()
    try:
        with _build_client(slot) as client:
            response = client.embeddings.create(
                model=model,
                input=text,
                encoding_format="float",
                extra_headers={"X-Priority": priority.value},
                timeout=effective_timeout,
            )
    except openai.OpenAIError as exc:
        latency_ms = int((time.monotonic() - started) * 1000)
        status, error_code, mapped = _classify_sdk_error(exc, slot)
        _log_call(
            logging.WARNING,
            slot,
            model,
            priority,
            status,
            latency_ms,
            event="ai.embeddings",
            error_code=error_code,
        )
        # Drop the SDK cause so raw response bodies cannot leak through chained tracebacks.
        raise mapped from None
    return _extract_embedding(response, model, priority, int((time.monotonic() - started) * 1000))
