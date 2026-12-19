from datetime import UTC, datetime

import pytest
from django.db import IntegrityError

from conversations.models import ClinicSettings, Conversation, StyleExample

pytestmark = pytest.mark.django_db

SETTINGS_URL = "/api/settings/clinic/"


def test_clinic_settings_requires_auth(client, with_service_token):
    assert client.get(SETTINGS_URL).status_code == 401
    assert client.patch(SETTINGS_URL, {"clinic_faq": "x"}, content_type="application/json").status_code == 401
    assert client.get(SETTINGS_URL, headers=with_service_token).status_code == 401


def test_clinic_settings_get_auto_creates_singleton_with_empty_defaults(api):
    assert ClinicSettings.objects.count() == 0

    response = api.get(SETTINGS_URL)

    assert response.status_code == 200
    body = response.json()
    assert body["clinic_faq"] == ""
    assert body["style_profile"] == ""
    assert body["style_profile_edited_by_user"] is False
    assert body["updated_at"]
    assert ClinicSettings.objects.count() == 1


def test_clinic_settings_patch_faq_keeps_edited_flag_false(api):
    response = api.patch(
        SETTINGS_URL,
        {
            "clinic_faq": "Rua das Flores, 123. Seg-Sex 8h-18h. Aceitamos Pix e cartões.",
            "style_profile_edited_by_user": True,  # read-only, must be ignored
        },
    )

    assert response.status_code == 200
    body = response.json()
    assert body["clinic_faq"] == "Rua das Flores, 123. Seg-Sex 8h-18h. Aceitamos Pix e cartões."
    assert body["style_profile"] == ""
    assert body["style_profile_edited_by_user"] is False


def test_clinic_settings_patch_unchanged_style_profile_keeps_flag_false(api):
    ClinicSettings.load()

    response = api.patch(SETTINGS_URL, {"style_profile": ""})

    assert response.status_code == 200
    assert response.json()["style_profile_edited_by_user"] is False


def test_clinic_settings_patch_style_profile_sets_edited_flag_true(api):
    response = api.patch(
        SETTINGS_URL,
        {"style_profile": "Tom acolhedor e objetivo, trata pacientes pelo primeiro nome."},
    )

    assert response.status_code == 200
    body = response.json()
    assert body["style_profile"] == "Tom acolhedor e objetivo, trata pacientes pelo primeiro nome."
    assert body["style_profile_edited_by_user"] is True
    assert ClinicSettings.load().style_profile_edited_by_user is True


def test_admin_cannot_add_a_second_clinic_settings_row(client, as_dentist):
    add_url = "/admin/conversations/clinicsettings/add/"
    assert client.get(add_url, headers=as_dentist).status_code == 200

    ClinicSettings.objects.create(style_profile="Tom acolhedor.", style_profile_edited_by_user=True)

    assert client.get(add_url, headers=as_dentist).status_code == 403
    assert ClinicSettings.objects.get().style_profile == "Tom acolhedor."


def test_style_example_stores_pgvector_embedding():
    conversation = Conversation.objects.create(
        remote_jid="5511988887777@s.whatsapp.net",
        phone="+5511988887777",
        push_name="Carla Mendes",
    )
    vector = [0.25, -0.5, 0.75, 0.125]
    example = StyleExample.objects.create(
        conversation=conversation,
        patient_burst="Bom dia! Vocês atendem amanhã de manhã?",
        dentist_reply="Bom dia, Carla! Sim, temos horário às 9h30.",
        source_message_id="msg-reply-001",
        timestamp=datetime(2026, 6, 1, 12, 0, tzinfo=UTC),
        embedding=vector,
    )

    reloaded = StyleExample.objects.get(pk=example.pk)
    assert list(reloaded.embedding) == pytest.approx(vector)
    assert reloaded.active is True


def test_style_example_enforces_partial_uniqueness_on_source_message_id():
    conversation = Conversation.objects.create(
        remote_jid="5511977776666@s.whatsapp.net",
        phone="+5511977776666",
        push_name="Marcos Silva",
    )
    ts = datetime(2026, 6, 2, 14, 0, tzinfo=UTC)

    # Blank source_message_id may repeat in the same conversation.
    StyleExample.objects.create(
        conversation=conversation,
        patient_burst="Oi, qual o endereço?",
        dentist_reply="Rua das Flores, 123, Marcos!",
        source_message_id="",
        timestamp=ts,
    )
    StyleExample.objects.create(
        conversation=conversation,
        patient_burst="E o estacionamento?",
        dentist_reply="Temos convênio ao lado.",
        source_message_id="",
        timestamp=ts,
    )

    # Non-blank source_message_id must be unique per conversation.
    StyleExample.objects.create(
        conversation=conversation,
        patient_burst="Posso remarcar para quinta?",
        dentist_reply="Claro, Marcos! Quinta às 15h fica bom?",
        source_message_id="msg-reply-unique",
        timestamp=ts,
    )
    with pytest.raises(IntegrityError):
        StyleExample.objects.create(
            conversation=conversation,
            patient_burst="Duplicado",
            dentist_reply="Duplicado",
            source_message_id="msg-reply-unique",
            timestamp=ts,
        )


def test_clinic_settings_scheduling_rules_round_trip(api):
    assert api.get(SETTINGS_URL).json()["scheduling_rules"] == ""

    response = api.patch(SETTINGS_URL, {"scheduling_rules": "Avaliações só pela manhã."})

    assert response.status_code == 200
    assert api.get(SETTINGS_URL).json()["scheduling_rules"] == "Avaliações só pela manhã."
    assert ClinicSettings.load().scheduling_rules == "Avaliações só pela manhã."


def test_clinic_settings_insert_without_scheduling_rules_uses_db_default():
    # An older app version doesn't know the column; the database must fill it in.
    from django.db import connection

    with connection.cursor() as cursor:
        cursor.execute(
            "INSERT INTO conversations_clinicsettings (clinic_faq, style_profile, style_profile_edited_by_user, updated_at)"
            " VALUES ('', '', false, now())"
        )

    assert ClinicSettings.objects.get().scheduling_rules == ""
