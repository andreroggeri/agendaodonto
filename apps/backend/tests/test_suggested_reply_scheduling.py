"""Scheduling actions on suggested-reply Drafts (#472), behind AI_SCHEDULING_ENABLED. AI mocked at the SDK edge."""

import json
from datetime import date, datetime
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock
from zoneinfo import ZoneInfo

import openai
import pytest
from django.utils import timezone

from appointments.models import Appointment
from availability.models import WorkingHours
from conversations import tasks
from conversations.models import ChatMessage, ClinicSettings, Conversation, SuggestedReply
from patients.models import Patient

pytestmark = pytest.mark.django_db

SP = ZoneInfo("America/Sao_Paulo")
MONDAY = date(2027, 1, 4)
PHONE = "+5511987654321"


def at(hour: int, day: int = 4) -> str:
    return datetime(2027, 1, day, hour, tzinfo=SP).isoformat(timespec="minutes")


@pytest.fixture(autouse=True)
def clinic(settings, monkeypatch):
    settings.AI_BASE_URL, settings.AI_API_KEY = "http://ai.internal/v1", "test-ai-key"
    settings.AI_MODEL, settings.AI_MODEL_EMBEDDINGS = "chat-model", ""  # no style examples
    settings.AI_SCHEDULING_ENABLED = True
    monkeypatch.setattr(timezone, "now", lambda: datetime(2027, 1, 3, 20, tzinfo=SP))  # Sunday evening
    WorkingHours.objects.create(weekday=0, start_time="08:00", end_time="12:00")
    WorkingHours.objects.create(weekday=0, start_time="14:00", end_time="18:00")
    ClinicSettings.objects.update_or_create(pk=1, defaults={"scheduling_rules": "Avaliações só à tarde."})


@pytest.fixture
def maria():
    return Patient.objects.create(name="Maria Souza", phone=PHONE, sex="F")


@pytest.fixture
def consulta(maria):
    Appointment.objects.create(patient=maria, start=datetime(2027, 1, 5, 10, tzinfo=SP), status="cancelled")
    return Appointment.objects.create(patient=maria, start=datetime(2027, 1, 4, 9, tzinfo=SP), duration=60)


@pytest.fixture
def suggestion():
    conversation = Conversation.objects.create(remote_jid="5511987654321@s.whatsapp.net", phone=PHONE)
    message = ChatMessage.objects.create(
        conversation=conversation,
        external_id="P1",
        from_me=False,
        type="conversation",
        text="Oi! Tem horário segunda às 15h?",
        timestamp=datetime(2027, 1, 3, 19, tzinfo=SP),
    )
    return SuggestedReply.objects.create(conversation=conversation, trigger_message=message)


def reply(scheduling=None, *, action="draft", text="Oi, Maria! Tenho segunda às 15h, pode ser?") -> dict[str, Any]:
    reason = "Dor de dente" if action == "needs_dentist" else ""
    outcome = {"action": action, "category": "appointment", "confidence": 0.9, "reason": reason, "reply": text}
    return {**outcome, "scheduling": scheduling}


def action(kind: str, **fields) -> dict[str, Any]:
    empty = {
        "patient_id": None,
        "new_patient": None,
        "appointment_id": None,
        "start": None,
        "offered_times": [],
        "duration": None,
    }
    return {"type": kind, **empty, **fields}


@pytest.fixture
def model(monkeypatch):
    """The OpenAI SDK, answering with the queued outcomes in order."""
    queued: list[dict[str, Any]] = []

    def create(**_kwargs):
        item = queued.pop(0)
        if isinstance(item, Exception):
            raise item
        content = json.dumps(item)
        usage = SimpleNamespace(prompt_tokens=100, completion_tokens=20)
        message = SimpleNamespace(message=SimpleNamespace(content=content))
        return SimpleNamespace(choices=[message], model="chat-model", usage=usage)

    chat = MagicMock(side_effect=create)
    sdk = MagicMock()
    sdk.chat.completions.create = chat
    sdk.__enter__.return_value = sdk
    monkeypatch.setattr(openai, "OpenAI", MagicMock(return_value=sdk))
    chat.queue = queued.extend
    return chat


def run(suggestion: SuggestedReply) -> SuggestedReply:
    tasks.generate_suggested_reply(suggestion.id, "high")
    suggestion.refresh_from_db()
    return suggestion


def test_flag_off_keeps_the_old_prompt_and_format(settings, model, suggestion, consulta):
    settings.AI_SCHEDULING_ENABLED = False
    model.queue([{k: v for k, v in reply().items() if k != "scheduling"}])
    stored = run(suggestion)
    kwargs = model.call_args.kwargs
    assert "scheduling" not in kwargs["response_format"]["json_schema"]["schema"]["properties"]
    system, user = (message["content"] for message in kwargs["messages"])
    assert "Não invente preços, disponibilidade ou horários livres." in system
    assert "regras_agendamento" not in system
    assert "horarios_livres" not in user
    assert '"id"' not in user
    assert (stored.status, stored.action_proposed, stored.action_outcome) == (SuggestedReply.Status.READY, None, "")


def test_prompt_gives_rules_free_ranges_patients_and_appointments(model, suggestion, maria, consulta):
    model.queue([reply()])
    run(suggestion)
    kwargs = model.call_args.kwargs
    assert "scheduling" in kwargs["response_format"]["json_schema"]["schema"]["required"]
    system, user = (message["content"] for message in kwargs["messages"])
    assert "Ofereça somente horários dentro de horarios_livres" in system
    assert "horários livres" not in system
    assert "Avaliações só à tarde." in system
    context = json.loads(user)
    assert context["horarios_livres"] == [
        "seg 04/01: 08:00-09:00, 10:00-12:00, 14:00-18:00",
        "seg 11/01: 08:00-12:00, 14:00-18:00",
    ]
    [patient] = context["pacientes"]
    assert patient["id"] == maria.id
    assert [appointment["id"] for appointment in patient["proximas_consultas"]] == [consulta.id]


def test_free_ranges_round_inward_to_the_minute(model, suggestion, maria):
    Appointment.objects.create(patient=maria, start=datetime(2027, 1, 4, 9, 0, 20, tzinfo=SP), duration=60)
    Appointment.objects.create(patient=maria, start=datetime(2027, 1, 4, 10, 0, 50, tzinfo=SP), duration=60)
    model.queue([reply()])
    run(suggestion)
    context = json.loads(model.call_args.kwargs["messages"][1]["content"])
    # Free 08:00-09:00:20 shows as 08:00-09:00; 10:00:20-10:00:50 is under a minute and is dropped.
    assert context["horarios_livres"][0] == "seg 04/01: 08:00-09:00, 11:01-12:00, 14:00-18:00"


def test_valid_book_is_stored(model, suggestion, maria):
    book = action("book", patient_id=maria.id, start="2027-01-04T15:00")
    model.queue([reply(book)])
    stored = run(suggestion)
    assert stored.action_proposed == {**book, "start": at(15), "duration": 30}
    assert (stored.action_outcome, stored.action_blocked_reason, stored.action_times_unverified) == ("", "", False)
    assert stored.draft_text == "Oi, Maria! Tenho segunda às 15h, pode ser?"


def test_clashing_book_is_stored_as_blocked(model, suggestion, maria, consulta):
    model.queue([reply(action("book", new_patient="João Pereira", start=at(9)))])
    stored = run(suggestion)
    assert stored.action_outcome == SuggestedReply.ActionOutcome.BLOCKED
    assert stored.action_blocked_reason == "Conflita com a consulta de Maria Souza às 09:00."
    assert (stored.action_proposed or {}).get("new_patient") == "João Pereira"


def test_busy_offered_time_regenerates_once(model, suggestion, consulta):
    model.queue(
        [
            reply(action("offer_times", offered_times=[at(9), at(15)])),
            reply(action("offer_times", offered_times=[at(15)])),
        ]
    )
    stored = run(suggestion)
    assert model.call_count == 2
    retry = model.call_args.kwargs["messages"][-1]["content"]
    assert "04/01 09:00" in retry
    assert "15:00" not in retry
    assert (stored.action_proposed or {}).get("offered_times") == [at(15)]
    assert (stored.action_times_unverified, stored.prompt_tokens, stored.completion_tokens) == (False, 200, 40)


def test_busy_offered_time_twice_is_kept_unverified(model, suggestion, consulta):
    busy = action("offer_times", offered_times=[at(9)])
    model.queue([reply(busy), reply(busy)])
    stored = run(suggestion)
    assert model.call_count == 2
    assert (stored.action_proposed, stored.action_times_unverified) == ({**busy, "duration": 30}, True)


def test_regenerated_draft_breaking_style_keeps_the_first_unverified(model, suggestion, consulta):
    busy = action("offer_times", offered_times=[at(9)])
    styled = reply(action("offer_times", offered_times=[at(15)]), text="**Oi!** Tenho segunda às 15h.")
    model.queue([reply(busy), styled, styled])
    stored = run(suggestion)
    assert model.call_count == 3
    assert stored.status == SuggestedReply.Status.READY
    assert stored.draft_text == "Oi, Maria! Tenho segunda às 15h, pode ser?"
    assert (stored.action_proposed, stored.action_times_unverified) == ({**busy, "duration": 30}, True)
    assert (stored.prompt_tokens, stored.completion_tokens) == (300, 60)


def test_unavailable_regeneration_keeps_the_first_unverified(model, suggestion, consulta):
    busy = action("offer_times", offered_times=[at(9)])
    model.queue([reply(busy), openai.APITimeoutError(request=MagicMock())])
    stored = run(suggestion)
    assert model.call_count == 2
    assert stored.status == SuggestedReply.Status.READY
    assert stored.draft_text == "Oi, Maria! Tenho segunda às 15h, pode ser?"
    assert (stored.action_proposed, stored.action_times_unverified) == ({**busy, "duration": 30}, True)


def test_unknown_ids_drop_the_action_but_keep_the_draft(model, suggestion, maria, caplog):
    model.queue([reply(action("book", patient_id=maria.id + 1000, start=at(15)))])
    with caplog.at_level("INFO", logger="conversations.suggestions"):
        stored = run(suggestion)
    assert (stored.status, stored.action_proposed, stored.action_outcome) == (SuggestedReply.Status.READY, None, "")
    assert "reason=unknown Patient ID" in caplog.text


def test_out_of_range_time_drops_the_action_but_keeps_the_draft(model, suggestion, maria):
    model.queue([reply(action("book", patient_id=maria.id, start="9999-12-31T23:59:00-03:00"))])
    stored = run(suggestion)
    assert (stored.status, stored.action_proposed, stored.action_outcome) == (SuggestedReply.Status.READY, None, "")


def test_needs_dentist_has_no_action(model, suggestion, maria):
    model.queue([reply(action("book", patient_id=maria.id, start=at(15)), action="needs_dentist", text="")])
    stored = run(suggestion)
    assert stored.status == SuggestedReply.Status.NEEDS_DENTIST
    assert stored.action_proposed is None
