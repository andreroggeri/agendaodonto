"""Card reading with made-up cards only. The AI service is faked at the HTTP transport."""

import base64
import io
import json
import logging
from collections.abc import Callable
from datetime import date

import httpx2
import openai
import pytest
from PIL import Image, ImageDraw, ImageFont

from ai.client import AIError, AIPriority, AIUnavailableError
from cards import reading
from cards.reading import CardReading, UnreadableImageError, card_number_candidates, ocr_text, read_card

AI_URL = "http://ai.internal/v1"
PLANS = ["Plano Teste", "Sorriso Exemplo"]
OCR_LINES = ["PLANO TESTE", "Cartão 0123 4567 8901", "MARIA EXEMPLO", "Nasc. 01/02/1990"]
FAKE_IMAGE = b"\x89PNG-made-up-card"
SECRETS = ("MARIA EXEMPLO", "012345678901", "999999999999", "Maria Exemplo")


def _synthetic_card() -> bytes:
    img = Image.new("RGB", (640, 400), "white")
    draw = ImageDraw.Draw(img)
    font = ImageFont.load_default(size=36)
    for y, text in ((40, "PLANO TESTE"), (140, "0123 4567 8901"), (240, "MARIA EXEMPLO")):
        draw.text((30, y), text, fill="black", font=font)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def _answer(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {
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
    return {**base, **overrides}


@pytest.fixture
def fake_ai(settings, monkeypatch):
    """Route the real OpenAI SDK through a fake transport; returns the seen requests and a responder setter."""
    settings.AI_BASE_URL, settings.AI_API_KEY, settings.AI_MODEL, settings.AI_MODEL_VISION = AI_URL, "k", "m", "vl"
    seen: list[dict[str, object]] = []
    state: dict[str, Callable[[], httpx2.Response]] = {}

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append({"headers": request.headers, "body": json.loads(request.content)})
        return state["respond"]()

    real_client = openai.OpenAI

    def client(*, base_url: str, api_key: str, max_retries: int) -> openai.OpenAI:
        transport = httpx2.MockTransport(handler)
        return real_client(
            base_url=base_url, api_key=api_key, max_retries=max_retries, http_client=httpx2.Client(transport=transport)
        )

    monkeypatch.setattr(openai, "OpenAI", client)

    def reply(content: object = None, status: int = 200) -> None:
        text = content if isinstance(content, str) else json.dumps(content or _answer())
        body = {
            "id": "x",
            "object": "chat.completion",
            "created": 0,
            "model": "vl",
            "choices": [{"index": 0, "finish_reason": "stop", "message": {"role": "assistant", "content": text}}],
        }
        state["respond"] = lambda: httpx2.Response(status, json=body if status == 200 else {"error": "busy"})

    reply()
    return seen, reply


def test_candidates_strip_spaces_and_punctuation_dedupe_and_keep_order():
    lines = ["Cartão 0123 4567 8901", "CNS: 123.456", "0123-4567-8901", "Tel 12345", "Nasc. 01/02/1990"]
    assert card_number_candidates(lines) == ["012345678901", "123456", "01021990"]


def test_read_card_sends_one_vision_call_and_returns_validated_reading(fake_ai, caplog):
    seen, _ = fake_ai
    caplog.set_level(logging.DEBUG)
    result = read_card(FAKE_IMAGE, "image/png", OCR_LINES, PLANS)
    assert result == CardReading(
        is_card=True,
        plan="Plano Teste",
        plan_text_read="PLANO TESTE",
        card_number="012345678901",
        beneficiary_name="Maria Exemplo",
        birth_date=date(1990, 2, 1),
        expiry=date(2027, 3, 31),
        product="Odonto Básico",
        sex_guess="F",
        model="vl",
        latency_ms=result.latency_ms,
    )
    [call] = seen
    body = call["body"]
    assert isinstance(body, dict)
    assert call["headers"]["x-priority"] == "low"
    assert body["model"] == "vl"
    assert body["chat_template_kwargs"] == {"enable_thinking": False}
    schema = body["response_format"]["json_schema"]["schema"]["properties"]
    assert schema["plan"]["enum"] == [*PLANS, "outra"]
    assert schema["card_number"]["enum"] == ["012345678901", "01021990", "nenhum"]
    assert schema["sex_guess"]["enum"] == ["M", "F"]
    image, ocr = body["messages"][1]["content"]
    assert image["image_url"]["url"] == "data:image/png;base64," + base64.b64encode(FAKE_IMAGE).decode()
    assert "MARIA EXEMPLO" in ocr["text"]
    for secret in SECRETS:
        assert secret not in caplog.text


def test_model_cannot_add_digits_or_plans(fake_ai):
    _, reply = fake_ai
    reply(_answer(card_number="999999999999", plan="Plano Inventado", sex_guess="X", birth_date="ontem", expiry=""))
    result = read_card(FAKE_IMAGE, "image/jpeg", OCR_LINES, PLANS, priority=AIPriority.HIGH)
    assert (result.card_number, result.plan, result.sex_guess) == ("", "outra", "")
    assert (result.birth_date, result.expiry) == (None, None)


def test_no_candidates_and_no_plans_still_give_valid_enums(fake_ai):
    seen, reply = fake_ai
    reply(_answer(is_card=False, plan="outra", card_number="nenhum"))
    result = read_card(FAKE_IMAGE, "image/jpeg", ["foto de um gato"], [])
    props = seen[0]["body"]["response_format"]["json_schema"]["schema"]["properties"]
    assert (props["card_number"]["enum"], props["plan"]["enum"]) == (["nenhum"], ["outra"])
    assert (result.is_card, result.card_number, result.plan) == (False, "", "outra")


@pytest.mark.parametrize("content", ["not json", json.dumps(["x"]), json.dumps(_answer(is_card="yes"))])
def test_malformed_model_output_is_an_ai_error_without_card_data(fake_ai, content):
    _, reply = fake_ai
    reply(content)
    with pytest.raises(AIError) as exc_info:
        read_card(FAKE_IMAGE, "image/png", OCR_LINES, PLANS)
    assert not any(secret in str(exc_info.value) for secret in SECRETS)


def test_busy_ai_raises_the_retryable_client_error(fake_ai):
    _, reply = fake_ai
    reply(status=503)
    with pytest.raises(AIUnavailableError):
        read_card(FAKE_IMAGE, "image/png", OCR_LINES, PLANS)


def test_real_rapidocr_reads_a_synthetic_card(caplog):
    caplog.set_level(logging.DEBUG)
    lines = ocr_text(_synthetic_card())
    assert "0123 4567 8901" in lines
    assert card_number_candidates(lines) == ["012345678901"]
    assert "MARIA" not in caplog.text
    with pytest.raises(UnreadableImageError):
        ocr_text(b"not an image")


def test_month_end_expiry_handles_short_years():
    assert reading.parse_card_date("02/28", month_end=True) == date(2028, 2, 29)
    assert reading.parse_card_date("02/28") is None


@pytest.mark.parametrize(
    ("printed", "expected"),
    [
        ("01/02/55", date(1955, 2, 1)),
        ("01/02/05", date(2005, 2, 1)),
        ("01/02/1990", date(1990, 2, 1)),
        ("", None),
        ("01/02/2404", None),
        ("01/01/2130", None),
        ("29/02/2400", None),
    ],
)
def test_two_digit_birth_year_in_the_future_means_last_century(printed, expected):
    assert reading.parse_birth_date(printed) == expected
