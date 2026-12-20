import logging
from collections.abc import Callable
from json import JSONDecodeError
from traceback import format_exception
from types import SimpleNamespace
from unittest.mock import MagicMock

import openai
import pytest
from celery import Task, shared_task
from openai.types.chat import ChatCompletionMessageParam

from ai import client as ai_client
from ai.client import AICompletionResult, AIDisabledError, AIError, AIPriority, AIUnavailableError, ModelSlot
from ai.tasks import AI_TASK_MAX_RETRIES, LIVE_SOURCE, require_live_source, retry_countdown, run_ai_task
from config.celery import app as celery_app

AI_URL = "http://ai.internal/v1"
SECRET_PROMPT = "Oi doutora, sou Maria Teste, posso remarcar minha limpeza?"
SECRET_REPLY = "Olá Maria Teste, podemos remarcar para quinta-feira."
SECRET_ERROR_BODY = "eco-confidencial-paciente-123"
MSG: list[ChatCompletionMessageParam] = [{"role": "user", "content": SECRET_PROMPT}]


def _fake_completion(content: str | None = SECRET_REPLY) -> SimpleNamespace:
    msg, usage = SimpleNamespace(content=content), SimpleNamespace(prompt_tokens=18, completion_tokens=11)
    return SimpleNamespace(choices=[SimpleNamespace(message=msg)], model="qwen-test", usage=usage)


def _status_error(exc_cls: type[openai.APIStatusError], code: int) -> openai.APIStatusError:
    resp = MagicMock(status_code=code, request=MagicMock(), headers={})
    return exc_cls(SECRET_ERROR_BODY, response=resp, body={"detail": SECRET_ERROR_BODY})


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
    for slot in ("REPLIES", "EXTRACTION", "VISION", "ASSISTANT"):
        setattr(settings, f"AI_MODEL_{slot}", "")
        setattr(settings, f"AI_BASE_URL_{slot}", "")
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


def test_a_slot_with_its_own_base_url_calls_that_server_and_others_keep_the_default(ai_configured, monkeypatch):
    ai_configured.AI_BASE_URL_REPLIES = "http://llama.internal/v1/"
    ctor, _ = _patch_openai(monkeypatch, return_value=_fake_completion())

    ai_client.chat_completion(slot=ModelSlot.REPLIES, messages=MSG, priority=AIPriority.HIGH)
    ai_client.chat_completion(slot=ModelSlot.VISION, messages=MSG, priority=AIPriority.HIGH)

    assert [c.kwargs["base_url"] for c in ctor.call_args_list] == ["http://llama.internal/v1", AI_URL]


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


@pytest.mark.parametrize(
    "sdk_error",
    [
        _status_error(openai.RateLimitError, 429),
        _status_error(openai.InternalServerError, 500),
        _status_error(openai.InternalServerError, 503),
        openai.APITimeoutError(request=MagicMock()),
        openai.APIConnectionError(message=SECRET_ERROR_BODY, request=MagicMock()),
    ],
)
def test_transient_errors_map_to_unavailable_without_leaking(ai_configured, monkeypatch, caplog, sdk_error):
    _patch_openai(monkeypatch, side_effect=sdk_error)
    caplog.set_level(logging.WARNING, logger="ai")
    with pytest.raises(AIUnavailableError) as excinfo:
        ai_client.chat_completion(slot=ModelSlot.REPLIES, messages=MSG, priority=AIPriority.HIGH)
    for secret in (SECRET_PROMPT, SECRET_ERROR_BODY):
        assert secret not in str(excinfo.value)
        assert secret not in caplog.text
    assert excinfo.value.__cause__ is None


@pytest.mark.parametrize(
    "sdk_error",
    [
        _status_error(openai.BadRequestError, 400),
        _status_error(openai.AuthenticationError, 401),
        openai.OpenAIError(SECRET_ERROR_BODY),
    ],
)
def test_client_errors_map_to_non_retryable_ai_error(ai_configured, monkeypatch, caplog, sdk_error):
    _patch_openai(monkeypatch, side_effect=sdk_error)
    caplog.set_level(logging.WARNING, logger="ai")
    with pytest.raises(AIError) as excinfo:
        ai_client.chat_completion(slot=ModelSlot.EXTRACTION, messages=MSG, priority=AIPriority.LOW)
    assert not isinstance(excinfo.value, AIUnavailableError)
    for secret in (SECRET_PROMPT, SECRET_ERROR_BODY):
        assert secret not in str(excinfo.value)
        assert secret not in caplog.text


def test_empty_completion_raises_ai_error(ai_configured, monkeypatch):
    for resp in (_fake_completion(content=None), SimpleNamespace(choices=[SimpleNamespace(message=None)])):
        _patch_openai(monkeypatch, return_value=resp)
        with pytest.raises(AIError) as excinfo:
            ai_client.chat_completion(slot=ModelSlot.REPLIES, messages=MSG, priority=AIPriority.HIGH)
        assert not isinstance(excinfo.value, AIUnavailableError)


@pytest.mark.parametrize(
    ("resp", "error"),
    [
        pytest.param(f"<html><body>Proxy error: {SECRET_REPLY}</body></html>", None, id="proxy-html"),
        pytest.param(SimpleNamespace(choices="not-a-list", model="m", usage=None), None, id="invalid-choices"),
        pytest.param(
            SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=["x"]))], model="m", usage=None),
            None,
            id="invalid-content",
        ),
        *(
            pytest.param(SimpleNamespace(choices=_fake_completion().choices, model=bad, usage=None), None, id=name)
            for name, bad in [
                ("invalid-model", {"error": SECRET_REPLY}),
                ("falsy-model-0", 0),
                ("falsy-model-false", False),
                ("falsy-model-list", []),
                ("falsy-model-dict", {}),
            ]
        ),
        pytest.param(
            SimpleNamespace(
                choices=_fake_completion().choices,
                model="m",
                usage=SimpleNamespace(prompt_tokens="18", completion_tokens=None),
            ),
            None,
            id="invalid-usage",
        ),
        pytest.param(None, JSONDecodeError(SECRET_REPLY, SECRET_REPLY, 0), id="invalid-json"),
        pytest.param(None, UnicodeDecodeError("utf-8", SECRET_REPLY.encode(), 0, 1, "bad"), id="invalid-encoding"),
    ],
)
def test_malformed_response_raises_ai_error(ai_configured, monkeypatch, caplog, resp, error):
    _patch_openai(monkeypatch, return_value=resp, side_effect=error)
    caplog.set_level(logging.INFO, logger="ai")
    with pytest.raises(AIError) as excinfo:
        ai_client.chat_completion(slot=ModelSlot.REPLIES, messages=MSG, priority=AIPriority.HIGH)
    assert type(excinfo.value) is AIError
    assert excinfo.value.__cause__ is None
    assert "status=malformed_response" in caplog.text
    assert SECRET_REPLY not in caplog.text
    assert SECRET_REPLY not in "".join(format_exception(excinfo.value))


def test_require_live_source_and_retry_countdown():
    require_live_source(LIVE_SOURCE)
    for bad in ("history", "backfill", ""):
        with pytest.raises(ValueError, match="live"):
            require_live_source(bad)
    delays = [retry_countdown(i) for i in range(AI_TASK_MAX_RETRIES)]
    assert delays == [60, 120, 240, 480, 900, 900]
    assert 30 * 60 <= sum(delays) <= 60 * 60


def test_run_ai_task_policy_with_real_celery_task():
    seen_retries: list[int] = []
    error: Exception | None = None
    fallback: Callable[[AIUnavailableError], str] | None = None

    @shared_task(bind=True)
    def demo_task(self: Task[[], str | None]) -> str | None:
        seen_retries.append(self.request.retries)

        def work() -> str:
            if error is not None:
                raise error
            return "ok"

        return run_ai_task(self, work, on_exhausted=fallback)

    celery_app.conf.task_always_eager = True
    try:
        assert demo_task.max_retries == 3
        assert demo_task.apply().get() == "ok"
        error, seen_retries[:] = AIDisabledError("off"), []
        assert demo_task.apply().get() is None
        assert seen_retries == [0]
        error, seen_retries[:] = AIError("bad"), []
        with pytest.raises(AIError):
            demo_task.apply(throw=True)
        assert seen_retries == [0]
        error, fallback, seen_retries[:] = AIUnavailableError("busy"), lambda _exc: "skipped", []
        assert demo_task.apply().get() == "skipped"
        assert seen_retries == list(range(AI_TASK_MAX_RETRIES + 1))
        fallback = None
        assert demo_task.apply().get() is None
    finally:
        celery_app.conf.task_always_eager = False


@pytest.mark.parametrize(("budget", "expected"), [(None, None), (256, {"thinking_budget_tokens": 256})])
def test_thinking_budget_is_sent_only_when_configured(ai_configured, monkeypatch, settings, budget, expected):
    settings.AI_THINKING_BUDGET_TOKENS = budget
    _, create = _patch_openai(monkeypatch, return_value=_fake_completion())
    ai_client.chat_completion(slot=ModelSlot.REPLIES, messages=MSG, priority=AIPriority.HIGH)
    assert create.call_args.kwargs["extra_body"] == expected


def test_thinking_off_disables_the_reasoning_block(ai_configured, monkeypatch, settings):
    settings.AI_THINKING_BUDGET_TOKENS = 256
    _, create = _patch_openai(monkeypatch, return_value=_fake_completion())
    ai_client.chat_completion(slot=ModelSlot.VISION, messages=MSG, priority=AIPriority.LOW, thinking=False)
    assert create.call_args.kwargs["extra_body"] == {"chat_template_kwargs": {"enable_thinking": False}}
