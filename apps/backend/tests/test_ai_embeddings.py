import logging
from types import SimpleNamespace
from unittest.mock import MagicMock

import openai
import pytest

from ai import client as ai_client
from ai.client import AIDisabledError, AIEmbeddingResult, AIError, AIPriority, AIUnavailableError, ModelSlot

AI_URL = "http://ai.internal/v1"
EMBED_MODEL = "nomic-embed-text"
SECRET_TEXT = "Olá Maria Teste, podemos confirmar sua limpeza para quinta-feira às 14h?"
SECRET_ERROR_BODY = "eco-confidencial-embedding-456"
FAKE_VECTOR = [0.1, -0.25, 0.5]


def _fake_embedding(vector: list[float] | None = None) -> SimpleNamespace:
    vec = FAKE_VECTOR if vector is None else vector
    return SimpleNamespace(
        data=[SimpleNamespace(embedding=vec)],
        model=EMBED_MODEL,
        usage=SimpleNamespace(prompt_tokens=14),
    )


def _status_error(exc_cls: type[openai.APIStatusError], code: int) -> openai.APIStatusError:
    resp = MagicMock(status_code=code, request=MagicMock(), headers={})
    return exc_cls(SECRET_ERROR_BODY, response=resp, body={"detail": SECRET_ERROR_BODY})


def _patch_openai(monkeypatch: pytest.MonkeyPatch, return_value: object = None, side_effect: Exception | None = None):
    create = MagicMock(return_value=return_value, side_effect=side_effect)
    sdk_client = MagicMock(embeddings=SimpleNamespace(create=create))
    sdk_client.__enter__.return_value = sdk_client
    ctor = MagicMock(return_value=sdk_client)
    monkeypatch.setattr(openai, "OpenAI", ctor)
    return ctor, create


@pytest.fixture
def embeddings_configured(settings):
    settings.AI_BASE_URL = AI_URL
    settings.AI_API_KEY = "test-ai-key"
    settings.AI_MODEL = "chat-default-model"
    settings.AI_MODEL_EMBEDDINGS = EMBED_MODEL
    return settings


def test_disabled_when_base_url_unset(settings, monkeypatch):
    settings.AI_BASE_URL = ""
    settings.AI_MODEL_EMBEDDINGS = EMBED_MODEL
    ctor, _ = _patch_openai(monkeypatch)
    with pytest.raises(AIDisabledError):
        ai_client.create_embedding(SECRET_TEXT, priority=AIPriority.LOW)
    ctor.assert_not_called()


def test_disabled_when_embeddings_model_unset_even_with_chat_default(settings, monkeypatch):
    settings.AI_BASE_URL = AI_URL
    settings.AI_MODEL = "chat-default-model"
    settings.AI_MODEL_EMBEDDINGS = ""
    ctor, _ = _patch_openai(monkeypatch)
    with pytest.raises(AIDisabledError):
        ai_client.resolve_model(ModelSlot.EMBEDDINGS)
    with pytest.raises(AIDisabledError):
        ai_client.create_embedding(SECRET_TEXT, priority=AIPriority.HIGH)
    ctor.assert_not_called()


@pytest.mark.parametrize(
    ("priority", "expected_read"),
    [
        (AIPriority.HIGH, 30.0),
        (AIPriority.LOW, 75.0),
    ],
)
def test_create_embedding_happy_path_and_metadata_only_log(
    embeddings_configured, monkeypatch, caplog, priority, expected_read
):
    ctor, create = _patch_openai(monkeypatch, return_value=_fake_embedding())
    caplog.set_level(logging.INFO, logger="ai")

    result = ai_client.create_embedding(SECRET_TEXT, priority=priority)

    ctor.assert_called_once_with(base_url=AI_URL, api_key="test-ai-key", max_retries=0)
    kw = create.call_args.kwargs
    assert kw["model"] == EMBED_MODEL
    assert kw["input"] == SECRET_TEXT
    assert kw["encoding_format"] == "float"
    assert kw["extra_headers"] == {"X-Priority": priority.value}
    assert (kw["timeout"].connect, kw["timeout"].read) == (4.0, expected_read)
    assert isinstance(result, AIEmbeddingResult)
    assert result.embedding == FAKE_VECTOR
    assert (result.model, result.prompt_tokens) == (EMBED_MODEL, 14)
    assert result.latency_ms >= 0
    for token in (
        "ai.embeddings",
        "slot=embeddings",
        f"model={EMBED_MODEL}",
        f"priority={priority.value}",
        "status=ok",
    ):
        assert token in caplog.text
    assert SECRET_TEXT not in caplog.text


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
def test_transient_errors_map_to_unavailable_without_leaking(embeddings_configured, monkeypatch, caplog, sdk_error):
    _patch_openai(monkeypatch, side_effect=sdk_error)
    caplog.set_level(logging.WARNING, logger="ai")
    with pytest.raises(AIUnavailableError) as excinfo:
        ai_client.create_embedding(SECRET_TEXT, priority=AIPriority.LOW)
    for secret in (SECRET_TEXT, SECRET_ERROR_BODY):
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
def test_client_errors_map_to_non_retryable_ai_error(embeddings_configured, monkeypatch, caplog, sdk_error):
    _patch_openai(monkeypatch, side_effect=sdk_error)
    caplog.set_level(logging.WARNING, logger="ai")
    with pytest.raises(AIError) as excinfo:
        ai_client.create_embedding(SECRET_TEXT, priority=AIPriority.LOW)
    assert not isinstance(excinfo.value, AIUnavailableError)
    for secret in (SECRET_TEXT, SECRET_ERROR_BODY):
        assert secret not in str(excinfo.value)
        assert secret not in caplog.text


@pytest.mark.parametrize(
    "response",
    [
        SimpleNamespace(data=[], model=EMBED_MODEL, usage=None),
        SimpleNamespace(data=[SimpleNamespace(embedding=[])], model=EMBED_MODEL, usage=None),
        SimpleNamespace(data=[None], model=EMBED_MODEL, usage=None),
    ],
)
def test_empty_embedding_raises_ai_error(embeddings_configured, monkeypatch, caplog, response):
    _patch_openai(monkeypatch, return_value=response)
    caplog.set_level(logging.WARNING, logger="ai")
    with pytest.raises(AIError) as excinfo:
        ai_client.create_embedding(SECRET_TEXT, priority=AIPriority.HIGH)
    assert not isinstance(excinfo.value, AIUnavailableError)
    assert "ai.embeddings" in caplog.text
    assert "empty_response" in caplog.text
    assert SECRET_TEXT not in caplog.text


@pytest.mark.parametrize("embedding", ["AQIDBA==", [0.1, "0.2"], [True, False]])
def test_malformed_embedding_raises_ai_error(embeddings_configured, monkeypatch, caplog, embedding):
    response = SimpleNamespace(data=[SimpleNamespace(embedding=embedding)], model=EMBED_MODEL, usage=None)
    _patch_openai(monkeypatch, return_value=response)
    caplog.set_level(logging.WARNING, logger="ai")
    with pytest.raises(AIError, match="malformed") as excinfo:
        ai_client.create_embedding(SECRET_TEXT, priority=AIPriority.HIGH)
    assert not isinstance(excinfo.value, AIUnavailableError)
    assert "malformed_response" in caplog.text
    assert SECRET_TEXT not in caplog.text


@pytest.mark.parametrize(
    "response",
    [
        SimpleNamespace(data={"bad": 1}, model=EMBED_MODEL, usage=None),
        SimpleNamespace(data=[{"embedding": FAKE_VECTOR}], model=EMBED_MODEL, usage=None),
        SimpleNamespace(data=[SimpleNamespace(embedding=FAKE_VECTOR)], model=EMBED_MODEL, usage={"prompt_tokens": 3}),
    ],
)
def test_malformed_envelope_raises_ai_error(embeddings_configured, monkeypatch, caplog, response):
    _patch_openai(monkeypatch, return_value=response)
    caplog.set_level(logging.WARNING, logger="ai")
    with pytest.raises(AIError, match="malformed") as excinfo:
        ai_client.create_embedding(SECRET_TEXT, priority=AIPriority.HIGH)
    assert not isinstance(excinfo.value, AIUnavailableError)
    assert excinfo.value.__cause__ is None
    assert "malformed_response" in caplog.text
