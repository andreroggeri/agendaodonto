import logging
from json import JSONDecodeError
from traceback import format_exception
from types import SimpleNamespace
from unittest.mock import MagicMock

import openai
import pytest
from openai.types.chat import ChatCompletionMessageParam

from ai import client as ai_client
from ai.client import AICompletionResult, AIDisabledError, AIError, AIPriority, AIUnavailableError, ModelSlot

AI_URL = "http://ai.internal/v1"
SECRET_PROMPT = "Oi doutora, sou Maria Teste, posso remarcar minha limpeza?"
SECRET_REPLY = "Olá Maria Teste, podemos remarcar para quinta-feira."
MSG: list[ChatCompletionMessageParam] = [{"role": "user", "content": SECRET_PROMPT}]


def _fake_completion(content: str | None = SECRET_REPLY) -> SimpleNamespace:
    msg, usage = SimpleNamespace(content=content), SimpleNamespace(prompt_tokens=18, completion_tokens=11)
    return SimpleNamespace(choices=[SimpleNamespace(message=msg)], model="qwen-test", usage=usage)


def _patch_openai(monkeypatch: pytest.MonkeyPatch, return_value: object = None, side_effect: Exception | None = None):
    create = MagicMock(return_value=return_value, side_effect=side_effect)
    sdk_client = MagicMock(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
    sdk_client.__enter__.return_value = sdk_client
    ctor = MagicMock(return_value=sdk_client)
    monkeypatch.setattr(openai, "OpenAI", ctor)
    return ctor, create


@pytest.fixture
def ai_configured(settings):
    settings.AI_BASE_URL, settings.AI_API_KEY, settings.AI_MODEL = AI_URL, "test-ai-key", "default-model"
    for attr in ("AI_MODEL_REPLIES", "AI_MODEL_EXTRACTION", "AI_MODEL_VISION", "AI_MODEL_ASSISTANT"):
        setattr(settings, attr, "")
    return settings


def test_disabled_when_base_url_unset(settings, monkeypatch):
    settings.AI_BASE_URL, settings.AI_MODEL = "", "default-model"
    ctor, _ = _patch_openai(monkeypatch)
    assert ai_client.is_enabled() is False
    with pytest.raises(AIDisabledError):
        ai_client.chat_completion(slot=ModelSlot.REPLIES, messages=MSG, priority=AIPriority.HIGH)
    ctor.assert_not_called()


def test_slot_resolution_fallback_and_missing_model(ai_configured):
    assert ai_client.is_enabled() is True
    assert ai_client.resolve_model(ModelSlot.REPLIES) == "default-model"
    ai_configured.AI_MODEL_REPLIES, ai_configured.AI_MODEL_VISION = "replies-model", "vision-model"
    assert ai_client.resolve_model(ModelSlot.REPLIES) == "replies-model"
    assert ai_client.resolve_model(ModelSlot.VISION) == "vision-model"
    assert ai_client.resolve_model(ModelSlot.EXTRACTION) == "default-model"
    ai_configured.AI_MODEL = ""
    with pytest.raises(AIDisabledError):
        ai_client.resolve_model(ModelSlot.ASSISTANT)


@pytest.mark.parametrize(
    ("slot", "priority", "expected_read"),
    [
        (ModelSlot.REPLIES, AIPriority.HIGH, 30.0),
        (ModelSlot.REPLIES, AIPriority.LOW, 75.0),
        (ModelSlot.VISION, AIPriority.HIGH, 75.0),
        (ModelSlot.EXTRACTION, AIPriority.LOW, 75.0),
    ],
)
def test_headers_timeouts_and_metadata_only_log(ai_configured, monkeypatch, caplog, slot, priority, expected_read):
    ctor, create = _patch_openai(monkeypatch, return_value=_fake_completion())
    caplog.set_level(logging.INFO, logger="ai")
    result = ai_client.chat_completion(
        slot=slot,
        messages=MSG,
        priority=priority,
        response_format={"type": "json_object"},
        temperature=0.2,
        max_tokens=128,
    )
    ctor.assert_called_once_with(base_url=AI_URL, api_key="test-ai-key", max_retries=0)
    kw = create.call_args.kwargs
    assert kw["extra_headers"] == {"X-Priority": priority.value}
    assert (kw["timeout"].connect, kw["timeout"].read) == (4.0, expected_read)
    assert kw["response_format"] == {"type": "json_object"}
    assert (kw["temperature"], kw["max_tokens"], kw["stream"]) == (0.2, 128, False)
    assert isinstance(result, AICompletionResult)
    assert (result.content, result.prompt_tokens, result.completion_tokens) == (SECRET_REPLY, 18, 11)
    assert result.latency_ms >= 0
    for token in (f"slot={slot.value}", f"priority={priority.value}", "status=ok"):
        assert token in caplog.text
    for secret in (SECRET_PROMPT, SECRET_REPLY):
        assert secret not in caplog.text


def test_blank_api_key_uses_placeholder(ai_configured, monkeypatch):
    ai_configured.AI_API_KEY = ""
    ctor, _ = _patch_openai(monkeypatch, return_value=_fake_completion())
    ai_client.chat_completion(slot=ModelSlot.REPLIES, messages=MSG, priority=AIPriority.LOW)
    ctor.assert_called_once_with(base_url=AI_URL, api_key="not-configured", max_retries=0)


def test_empty_completion_raises_ai_error(ai_configured, monkeypatch):
    for resp in (_fake_completion(content=None), SimpleNamespace(choices=[SimpleNamespace(message=None)])):
        _patch_openai(monkeypatch, return_value=resp)
        with pytest.raises(AIError) as excinfo:
            ai_client.chat_completion(slot=ModelSlot.REPLIES, messages=MSG, priority=AIPriority.HIGH)
        assert not isinstance(excinfo.value, AIUnavailableError)


@pytest.mark.parametrize(
    ("response", "error"),
    [
        pytest.param(f"<html>{SECRET_REPLY}</html>", None, id="proxy-html"),
        pytest.param(SimpleNamespace(choices={"error": SECRET_REPLY}), None, id="invalid-choices"),
        pytest.param(
            SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content={"error": SECRET_REPLY}))],
                model="qwen-test",
                usage=None,
            ),
            None,
            id="invalid-content",
        ),
        pytest.param(None, JSONDecodeError(SECRET_REPLY, SECRET_REPLY, 0), id="invalid-json"),
    ],
)
def test_malformed_completion_raises_metadata_only_ai_error(ai_configured, monkeypatch, caplog, response, error):
    _patch_openai(monkeypatch, return_value=response, side_effect=error)

    with pytest.raises(AIError, match="AI returned a malformed response") as excinfo:
        ai_client.chat_completion(slot=ModelSlot.REPLIES, messages=MSG, priority=AIPriority.HIGH)

    assert type(excinfo.value) is AIError
    assert "error_code=malformed_response" in caplog.text
    assert SECRET_REPLY not in caplog.text
    assert SECRET_REPLY not in "".join(format_exception(excinfo.value))
