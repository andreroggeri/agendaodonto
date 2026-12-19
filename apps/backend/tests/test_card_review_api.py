"""Reviewing an Insurance card read in Mensagens: the thread payload, the photo, Salvar and Ignorar.

S3 is mocked with moto. Names, numbers and plans are invented.
"""

import logging
from datetime import UTC, date, datetime

import boto3
import pytest
from django.db import DatabaseError, connection
from django.test.utils import CaptureQueriesContext
from moto import mock_aws

from cards.models import CardRead
from conversations.models import IMAGE_MESSAGE_TYPE, ChatMessage, Conversation
from dental_plans.models import DentalPlan
from patients.models import Patient

pytestmark = pytest.mark.django_db

S3_ENDPOINT, BUCKET = "http://garage.test:3900", "agendaodonto-card-photos"
PHOTO = b"\xff\xd8\xff\xe0 invented card photo bytes"
Status, Match = CardRead.Status, CardRead.MatchKind


@pytest.fixture
def s3(settings, monkeypatch):
    monkeypatch.setenv("MOTO_S3_CUSTOM_ENDPOINTS", S3_ENDPOINT)
    settings.CARD_PHOTOS_S3_ENDPOINT = S3_ENDPOINT
    settings.CARD_PHOTOS_S3_BUCKET = BUCKET
    settings.CARD_PHOTOS_S3_ACCESS_KEY_ID = "test-key"
    settings.CARD_PHOTOS_S3_SECRET_ACCESS_KEY = "test-secret"
    with mock_aws():
        client = boto3.client(
            "s3",
            endpoint_url=S3_ENDPOINT,
            region_name="us-east-1",
            aws_access_key_id="test-key",
            aws_secret_access_key="test-secret",
        )
        client.create_bucket(Bucket=BUCKET)
        yield client


@pytest.fixture
def conversation():
    return Conversation.objects.create(remote_jid="5511988887777@s.whatsapp.net", phone="+5511988887777")


@pytest.fixture
def plan():
    return DentalPlan.objects.create(name="Plano Inventado")


@pytest.fixture
def patient(conversation):
    return Patient.objects.create(
        name="Rita Inventada", phone=conversation.phone, sex="F", card_number="000", birth_date=date(1980, 1, 1)
    )


def make_read(conversation, external_id="IMG1", **kwargs):
    message = ChatMessage.objects.create(
        conversation=conversation,
        external_id=external_id,
        from_me=False,
        type=IMAGE_MESSAGE_TYPE,
        source=ChatMessage.Source.LIVE,
        timestamp=datetime(2026, 12, 6, 12, 0, tzinfo=UTC),
    )
    return CardRead.objects.create(message=message, **kwargs)


@pytest.fixture
def matched(conversation, patient, plan):
    return make_read(
        conversation,
        match_kind=Match.CARD_NUMBER,
        patient=patient,
        plan_name=plan.name,
        dental_plan=plan,
        plan_text_read="PLANO INVENTADO",
        card_number="987654321",
        birth_date=date(2015, 4, 3),
        expiry=date(2027, 3, 31),
        photo_key="card-photos/abc.jpg",
    )


def test_thread_returns_card_read_per_image_without_extra_queries(api, conversation, matched, plan, patient):
    ChatMessage.objects.create(
        conversation=conversation,
        external_id="TXT1",
        from_me=False,
        type="conversation",
        text="Oi",
        source=ChatMessage.Source.LIVE,
        timestamp=datetime(2026, 12, 6, 12, 1, tzinfo=UTC),
    )
    url = f"/api/conversations/{conversation.id}/messages/"
    api.get(url)  # warm up the Remote-Email session
    with CaptureQueriesContext(connection) as one:
        api.get(url)
    for i in range(3):
        make_read(conversation, f"IMG{i + 2}", match_kind=Match.TIE)
    with CaptureQueriesContext(connection) as four:
        messages = {m["external_id"]: m for m in api.get(url).json()}
    assert len(four) == len(one)

    image, text = messages["IMG1"], messages["TXT1"]
    assert text["card_read"] is None
    assert image["card_read"] == {
        "id": matched.id,
        "status": "pending",
        "match_kind": "card_number",
        "patient": {"id": patient.id, "name": "Rita Inventada"},
        "plan_name": "Plano Inventado",
        "dental_plan": {"id": plan.id, "name": "Plano Inventado"},
        "plan_text_read": "PLANO INVENTADO",
        "card_number": "987654321",
        "birth_date": "2015-04-03",
        "expiry": "2027-03-31",
        "photo_available": True,
        "save_blocked_reason": None,
    }
    tie = messages["IMG2"]["card_read"]
    assert (tie["patient"], tie["photo_available"]) == (None, False)
    assert tie["save_blocked_reason"] == "Mais de um paciente encontrado. Escolha o paciente."


def test_endpoints_need_auth(client, matched):
    base = f"/api/card-reads/{matched.id}/"
    assert client.get(f"{base}photo/").status_code == 401
    assert client.post(f"{base}save/", content_type="application/json").status_code == 401
    assert client.post(f"{base}ignore/", content_type="application/json").status_code == 401
    matched.refresh_from_db()
    assert matched.status == Status.PENDING


def test_photo_streams_private_bytes_and_never_logs_them(api, s3, matched, caplog):
    s3.put_object(Bucket=BUCKET, Key=matched.photo_key, Body=PHOTO, ContentType="image/jpeg")
    caplog.set_level(logging.DEBUG)

    response = api.get(f"/api/card-reads/{matched.id}/photo/")

    assert response.status_code == 200
    assert response.content == PHOTO
    assert response["Content-Type"] == "image/jpeg"
    assert response["Cache-Control"] == "private, no-store"
    assert response["X-Content-Type-Options"] == "nosniff"
    assert "invented card photo" not in caplog.text
    assert repr(PHOTO) not in caplog.text


def test_photo_media_type_is_normalized_before_serving(api, s3, matched):
    s3.put_object(Bucket=BUCKET, Key=matched.photo_key, Body=PHOTO, ContentType="IMAGE/JPEG; charset=binary")
    response = api.get(f"/api/card-reads/{matched.id}/photo/")
    assert (response.status_code, response["Content-Type"]) == (200, "image/jpeg")


@pytest.mark.parametrize("content_type", ["text/html", "image/svg+xml", "Image/SVG+xml", "application/octet-stream"])
def test_photo_404_when_the_stored_object_is_not_a_raster_image(api, s3, matched, content_type):
    s3.put_object(Bucket=BUCKET, Key=matched.photo_key, Body=b"<script>1</script>", ContentType=content_type)

    assert api.get(f"/api/card-reads/{matched.id}/photo/").status_code == 404


def test_photo_404_when_the_store_fails(api, s3, matched, caplog):
    s3.delete_bucket(Bucket=BUCKET)
    assert api.get(f"/api/card-reads/{matched.id}/photo/").status_code == 404
    assert "unavailable: NoSuchBucket" in caplog.text
    assert matched.photo_key not in caplog.text


def test_photo_404_when_expired_or_missing_and_read_still_works(api, s3, matched):
    url = f"/api/card-reads/{matched.id}/photo/"
    assert api.get(url).status_code == 404  # key set, object gone from the store
    CardRead.objects.filter(pk=matched.pk).update(photo_key="")
    assert api.get(url).status_code == 404
    assert api.get("/api/card-reads/999999/photo/").status_code == 404
    assert api.post(f"/api/card-reads/{matched.id}/save/", {}).status_code == 200


def test_save_writes_plan_card_number_and_birth_date_only(api, matched, patient, plan):
    response = api.post(f"/api/card-reads/{matched.id}/save/", {})

    assert response.status_code == 200
    assert response.json()["status"] == "saved"
    assert response.json()["patient"] == {"id": patient.id, "name": "Rita Inventada"}
    patient.refresh_from_db()
    assert (patient.dental_plan, patient.card_number, patient.birth_date) == (plan, "987654321", date(2015, 4, 3))
    assert (patient.name, patient.sex) == ("Rita Inventada", "F")
    assert api.post(f"/api/card-reads/{matched.id}/save/", {}).json() == {
        "code": "not_pending",
        "detail": "Esta carteirinha já foi revisada.",
    }


def test_save_keeps_birth_date_and_card_number_when_read_is_empty(api, matched, patient):
    CardRead.objects.filter(pk=matched.pk).update(birth_date=None, card_number="")

    assert api.post(f"/api/card-reads/{matched.id}/save/", {}).status_code == 200

    patient.refresh_from_db()
    assert (patient.card_number, patient.birth_date) == ("000", date(1980, 1, 1))


@pytest.mark.parametrize(
    ("change", "status_code", "code", "detail"),
    [
        ({"status": Status.IGNORED}, 409, "not_pending", "Esta carteirinha já foi revisada."),
        ({"status": Status.FAILED}, 409, "not_pending", "Esta carteirinha já foi revisada."),
        ({"match_kind": Match.TIE, "patient": None}, 400, "no_single_patient", "Mais de um paciente encontrado."),
        ({"match_kind": Match.NEW, "patient": None}, 400, "no_single_patient", "Nenhum paciente encontrado"),
        ({"patient": None}, 400, "no_single_patient", "Nenhum paciente encontrado"),
        ({"plan_name": "outra", "dental_plan": None}, 400, "unknown_plan", "Convênio não cadastrado."),
        ({"dental_plan": None}, 400, "unknown_plan", "Convênio não cadastrado."),
    ],
)
def test_save_refusals(api, matched, patient, change, status_code, code, detail):
    CardRead.objects.filter(pk=matched.pk).update(**change)

    response = api.post(f"/api/card-reads/{matched.id}/save/", {})

    assert response.status_code == status_code
    assert response.json()["code"] == code
    assert response.json()["detail"].startswith(detail)
    patient.refresh_from_db()
    assert (patient.dental_plan, patient.card_number) == (None, "000")


def test_save_rolls_back_patient_when_marking_saved_fails(api, matched, patient):
    with connection.cursor() as cursor:
        cursor.execute(
            "CREATE FUNCTION refuse_card_read_update() RETURNS trigger AS $$ "
            "BEGIN RAISE EXCEPTION 'refused'; END $$ LANGUAGE plpgsql; "
            "CREATE TRIGGER refuse_update BEFORE UPDATE ON cards_cardread "
            "FOR EACH ROW EXECUTE FUNCTION refuse_card_read_update();"
        )

    with pytest.raises(DatabaseError):
        api.post(f"/api/card-reads/{matched.id}/save/", {})

    patient.refresh_from_db()
    assert (patient.dental_plan, patient.card_number, patient.birth_date) == (None, "000", date(1980, 1, 1))


def test_ignore_marks_pending_read_ignored_once(api, matched, patient):
    url = f"/api/card-reads/{matched.id}/ignore/"

    response = api.post(url, {})

    assert response.status_code == 200
    assert response.json()["status"] == "ignored"
    assert api.post(url, {}).status_code == 409
    assert api.post(f"/api/card-reads/{matched.id}/save/", {}).status_code == 409
    patient.refresh_from_db()
    assert patient.dental_plan is None
