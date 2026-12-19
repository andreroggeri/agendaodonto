import json
from datetime import UTC, datetime, timedelta
from unittest.mock import Mock

import pytest

from ai.client import AICompletionResult, AIError, AIPriority, ModelSlot
from appointments.models import Appointment
from conversations import suggestions
from conversations.models import ChatMessage, ClinicSettings, Conversation, StyleExample
from conversations.queries import PatientAppointments, load_patients_by_phone
from dental_plans.models import DentalPlan
from patients.models import Patient


def test_prompt_grounds_shared_phone_context_and_separates_style_examples(monkeypatch):
    phone = "+5511999999999"
    booked = Appointment(start=datetime(2026, 12, 7, 17, tzinfo=UTC), status=Appointment.Status.CONFIRMED)
    follow_up = Appointment(start=booked.start + timedelta(days=7))
    lia = Patient(name="Lia Teste", sex="F", dental_plan=DentalPlan(name="Plano Teste"))
    leo = Patient(name="Leo Teste", sex="M")
    patients = [PatientAppointments(lia, [booked, follow_up], []), PatientAppointments(leo, [], [booked])]
    loader = Mock(return_value={phone: patients})
    monkeypatch.setattr(suggestions, "load_patients_by_phone", loader)
    monkeypatch.setattr(
        ClinicSettings,
        "load",
        lambda: ClinicSettings(style_profile="Responder com carinho", clinic_faq="Aceitamos Pix"),
    )
    monkeypatch.setattr(suggestions.DentalPlan.objects, "values_list", lambda *args, **kw: ["Plano Teste"])
    retrieve = Mock(return_value=[StyleExample(patient_burst="Posso remarcar?", dentist_reply="Oii! Claro :)")])
    monkeypatch.setattr(suggestions, "retrieve_similar_examples", retrieve)
    messages = Mock()
    messages.select_related.return_value.order_by.return_value = [
        ChatMessage(from_me=False, transcript="É para a Lia"),
        ChatMessage(from_me=False, text="Estou com dor. Qual o horário da consulta?"),
        ChatMessage(from_me=True, text="Até logo!"),
    ]
    monkeypatch.setattr(Conversation, "messages", messages)
    conversation = Conversation(phone=phone)
    system, user = suggestions._build_prompt(
        conversation, priority=AIPriority.HIGH, steering_hint="Ofereça uma avaliação sexta às 14h"
    )
    assert system["role"] == "system"
    assert "Responder com carinho" in system["content"]
    assert "Aceitamos Pix" in system["content"]
    assert "Plano Teste" in system["content"]
    assert "Não invente preços" in system["content"]
    assert "somente uma resposta administrativa" in system["content"]
    assert "Nunca dê orientações clínicas" in system["content"]
    assert "informados explicitamente pela dentista na orientação" in system["content"]
    user_content = user["content"]
    assert isinstance(user_content, str)
    context = json.loads(user_content)
    assert [patient["nome"] for patient in context["pacientes"]] == ["Lia Teste", "Leo Teste"]
    assert [appointment["inicio"] for appointment in context["pacientes"][0]["proximas_consultas"]] == [
        "2026-12-07T14:00:00-03:00",
        "2026-12-14T14:00:00-03:00",
    ]
    assert context["pacientes"][1]["consultas_recentes"][0]["status"] == "confirmed"
    assert loader.call_args.kwargs == {"appointment_limit": 3}
    assert [message["texto"] for message in context["mensagens_recentes"]] == [
        "Até logo!",
        "Estou com dor. Qual o horário da consulta?",
        "É para a Lia",
    ]
    assert context["exemplos_de_estilo"] == [{"paciente": "Posso remarcar?", "dentista": "Oii! Claro :)"}]
    assert context["orientacao_dentista"] == "Ofereça uma avaliação sexta às 14h"
    assert phone not in user_content
    retrieve.assert_called_once_with(
        "Estou com dor. Qual o horário da consulta?\nÉ para a Lia", priority=AIPriority.HIGH
    )


@pytest.mark.django_db
def test_patient_appointments_are_bounded_independently_and_use_constant_queries(django_assert_num_queries):
    now = datetime(2026, 12, 7, 17, tzinfo=UTC)
    phone = "+5511999999999"
    lia = Patient.objects.create(name="Lia Teste", phone=phone, sex="F")
    leo = Patient.objects.create(name="Leo Teste", phone=phone, sex="M")
    for patient in (lia, leo):
        for days in (-5, -4, -3, -2, 2, 3, 4, 5):
            Appointment.objects.create(patient=patient, start=now + timedelta(days=days))
        Appointment.objects.create(patient=patient, start=now, status=Appointment.Status.CANCELLED)

    with django_assert_num_queries(3):
        matches = load_patients_by_phone({phone}, now, appointment_limit=3)[phone]

    assert {context.patient.id for context in matches} == {lia.id, leo.id}
    for context in matches:
        assert [(appointment.start - now).days for appointment in context.upcoming] == [2, 3, 4]
        assert [(appointment.start - now).days for appointment in context.recent] == [-2, -3, -4]


@pytest.fixture
def complete(monkeypatch):
    monkeypatch.setattr(suggestions, "_build_prompt", lambda *_args, **_kw: ({"role": "system", "content": "Regras"},))
    completion = Mock()
    monkeypatch.setattr(suggestions.ai_client, "chat_completion", completion)
    return completion


def _result(reply: str, **overrides: object) -> AICompletionResult:
    outcome = {"action": "draft", "category": "clinic_info", "confidence": 0.9, "reason": "", "reply": reply}
    return AICompletionResult(json.dumps({**outcome, **overrides}), "modelo-teste", 10, 20, 100)


def test_generation_retries_lint_once_and_tracks_both_model_calls(complete):
    complete.side_effect = [_result("**Sim!**"), _result("Oi! Aceitamos Pix sim :)")]
    result = suggestions.draft_suggestion(Conversation(), priority=AIPriority.HIGH)
    first, second = (call.kwargs for call in complete.call_args_list)
    assert first["slot"] == ModelSlot.REPLIES
    assert first["priority"] == AIPriority.HIGH
    assert first["response_format"]["json_schema"]["strict"]
    assert second["messages"][:-1] == first["messages"]
    assert "Markdown" in second["messages"][-1]["content"]
    assert result.reply == "Oi! Aceitamos Pix sim :)"
    assert (result.model, result.latency_ms, result.prompt_tokens, result.completion_tokens) == (
        "modelo-teste",
        200,
        20,
        40,
    )


def test_generation_preserves_abstention_without_a_draft(complete):
    complete.return_value = _result(
        "**Texto que deve ser descartado.**", action="needs_dentist", reason="Questão clínica", category="clinical"
    )
    result = suggestions.draft_suggestion(Conversation(), priority=AIPriority.LOW)
    assert (result.action, result.reason, result.reply) == ("needs_dentist", "Questão clínica", "")
    assert complete.call_count == 1


def test_generation_rejects_a_draft_that_fails_both_lint_attempts(complete):
    complete.return_value = _result("**Sim!**")
    with pytest.raises(AIError, match="style check"):
        suggestions.draft_suggestion(Conversation(), priority=AIPriority.LOW)
    assert complete.call_count == 2


@pytest.mark.parametrize(
    "content",
    [
        "[]",
        "<html>Falha</html>",
        '{"action":"draft","category":"clinic_info","confidence":true,"reason":"","reply":"Oi!"}',
    ],
)
def test_malformed_output_raises_a_metadata_only_ai_error(content):
    with pytest.raises(AIError, match=r"^AI returned an invalid suggested reply\.$"):
        suggestions._parse(content)
