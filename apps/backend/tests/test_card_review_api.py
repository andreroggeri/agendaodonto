"""Reviewing an Insurance card read in Mensagens: the thread payload, the photo, Salvar and Ignorar.

S3 is mocked with moto. Names, numbers and plans are invented.
"""

import logging
from datetime import UTC, date, datetime, timedelta

import boto3
import pytest
from celery.exceptions import OperationalError
from django.db import DatabaseError, connection
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from moto import mock_aws

from cards import tasks as card_tasks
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
        expiry=date(2099, 3, 31),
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
        tie = make_read(conversation, f"IMG{i + 2}", match_kind=Match.TIE, plan_name=plan.name, dental_plan=plan)
        tie.candidates.add(patient)
    with CaptureQueriesContext(connection) as four:
        messages = {m["external_id"]: m for m in api.get(url).json()}
    assert len(four) == len(one)

    image, text = messages["IMG1"], messages["TXT1"]
    assert text["card_read"] is None
    assert image["card_read"] == {
        "id": matched.id,
        "status": "pending",
        "match_kind": "card_number",
        "patient": {
            "id": patient.id,
            "name": "Rita Inventada",
            "birth_date": "1980-01-01",
            "dental_plan": None,
            "card_number": "000",
        },
        "candidates": [],
        "beneficiary_name": "",
        "sex_guess": "",
        "plan_name": "Plano Inventado",
        "dental_plan": {"id": plan.id, "name": "Plano Inventado"},
        "plan_text_read": "PLANO INVENTADO",
        "card_number": "987654321",
        "birth_date": "2015-04-03",
        "expiry": "2099-03-31",
        "photo_available": True,
        "save_blocked_reason": None,
        "auto_saved": False,
        "expired": False,
        "unreadable": ["beneficiary_name"],
        "retrying": False,
        "retry_available": False,
    }
    tie = messages["IMG2"]["card_read"]
    assert (tie["patient"], tie["photo_available"]) == (None, False)
    assert tie["candidates"] == [
        {
            "id": patient.id,
            "name": "Rita Inventada",
            "birth_date": "1980-01-01",
            "dental_plan": None,
            "card_number": "000",
        }
    ]
    assert tie["save_blocked_reason"] == "Escolha o paciente."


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
    assert response.json()["patient"]["birth_date"] == "2015-04-03"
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
        ({"match_kind": Match.TIE, "patient": None}, 400, "no_single_patient", "Escolha o paciente."),
        ({"match_kind": Match.NEW, "patient": None, "beneficiary_name": "Ana"}, 400, "sex_required", "Escolha o sexo"),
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
        cursor.execute(REFUSE_CARD_READ_UPDATE)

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


REFUSE_CARD_READ_UPDATE = (
    "CREATE FUNCTION refuse_card_read_update() RETURNS trigger AS $$ "
    "BEGIN RAISE EXCEPTION 'refused'; END $$ LANGUAGE plpgsql; "
    "CREATE TRIGGER refuse_update BEFORE UPDATE ON cards_cardread "
    "FOR EACH ROW EXECUTE FUNCTION refuse_card_read_update();"
)


@pytest.fixture
def new_read(conversation, plan):
    return make_read(
        conversation,
        match_kind=Match.NEW,
        beneficiary_name=" Caio Exemplo Fictício ",
        sex_guess="M",
        plan_name=plan.name,
        dental_plan=plan,
        card_number="555123",
        birth_date=date(2012, 8, 9),
    )


@pytest.fixture
def sibling(conversation):
    return Patient.objects.create(name="Rita Inventada", phone=conversation.phone, sex="F", birth_date=date(1990, 5, 5))


def test_new_patient_is_created_from_card_and_chat_phone(api, new_read, plan):
    payload = api.get(f"/api/conversations/{new_read.message.conversation_id}/messages/").json()[0]["card_read"]
    assert (payload["beneficiary_name"], payload["sex_guess"]) == (" Caio Exemplo Fictício ", "M")
    assert (payload["patient"], payload["save_blocked_reason"]) == (None, None)

    response = api.post(f"/api/card-reads/{new_read.id}/save/", {"new_patient": {"sex": "M"}})

    assert response.status_code == 200
    created = Patient.objects.get(name="Caio Exemplo Fictício")
    assert (created.phone, created.sex, created.dental_plan) == ("+5511988887777", "M", plan)
    assert (created.card_number, created.birth_date) == ("555123", date(2012, 8, 9))
    assert response.json()["status"] == "saved"
    assert (response.json()["patient"]["id"], response.json()["patient"]["birth_date"]) == (created.id, "2012-08-09")
    new_read.refresh_from_db()
    assert (new_read.patient, new_read.status) == (created, Status.SAVED)


def test_new_patient_uses_chosen_sex_over_guess(api, new_read):
    assert api.post(f"/api/card-reads/{new_read.id}/save/", {"new_patient": {"sex": "F"}}).status_code == 200
    assert Patient.objects.get(name="Caio Exemplo Fictício").sex == "F"


def test_new_patient_is_rolled_back_when_marking_saved_fails(api, new_read):
    with connection.cursor() as cursor:
        cursor.execute(REFUSE_CARD_READ_UPDATE)

    with pytest.raises(DatabaseError):
        api.post(f"/api/card-reads/{new_read.id}/save/", {"new_patient": {"sex": "M"}})

    assert not Patient.objects.exists()


@pytest.mark.parametrize(
    ("change", "detail"),
    [
        ({"beneficiary_name": ""}, "Não foi possível criar o paciente. Nome:"),
        ({"beneficiary_name": "Nome " * 30}, "Não foi possível criar o paciente. Nome:"),
        ({"birth_date": date(2099, 1, 1)}, "Não foi possível criar o paciente. Nascimento:"),
    ],
)
def test_new_patient_refused_by_patient_rules(api, new_read, change, detail):
    CardRead.objects.filter(pk=new_read.pk).update(**change)

    response = api.post(f"/api/card-reads/{new_read.id}/save/", {"new_patient": {"sex": "M"}})

    assert (response.status_code, response.json()["code"]) == (400, "invalid_patient")
    assert response.json()["detail"].startswith(detail)
    assert not Patient.objects.exists()
    new_read.refresh_from_db()
    assert new_read.status == Status.PENDING


def test_new_patient_refused_without_a_valid_chat_phone(api, new_read):
    Conversation.objects.filter(pk=new_read.message.conversation_id).update(phone="")

    response = api.post(f"/api/card-reads/{new_read.id}/save/", {"new_patient": {"sex": "M"}})

    assert response.json()["code"] == "invalid_patient"
    assert response.json()["detail"].startswith("Não foi possível criar o paciente. Telefone:")
    assert not Patient.objects.exists()


def test_new_read_without_name_asks_to_pick_a_patient(api, new_read):
    CardRead.objects.filter(pk=new_read.pk).update(beneficiary_name="")

    payload = api.get(f"/api/conversations/{new_read.message.conversation_id}/messages/").json()[0]["card_read"]

    assert payload["save_blocked_reason"] == "Nome não lido na carteirinha. Escolha o paciente."
    response = api.post(f"/api/card-reads/{new_read.id}/save/", {})
    assert response.status_code == 400
    assert response.json() == {"code": "no_single_patient", "detail": payload["save_blocked_reason"]}


def test_tie_saves_to_the_picked_candidate_only(api, conversation, plan, patient, sibling):
    tie = make_read(conversation, match_kind=Match.TIE, plan_name=plan.name, dental_plan=plan, card_number="777")
    tie.candidates.add(patient, sibling)
    url = f"/api/card-reads/{tie.id}/save/"
    payload = api.get(f"/api/conversations/{conversation.id}/messages/").json()[0]["card_read"]
    assert [c["birth_date"] for c in payload["candidates"]] == ["1980-01-01", "1990-05-05"]

    assert api.post(url, {}).json()["code"] == "no_single_patient"
    response = api.post(url, {"patient_id": sibling.id})

    assert response.status_code == 200
    assert response.json()["patient"]["id"] == sibling.id
    sibling.refresh_from_db()
    patient.refresh_from_db()
    assert (sibling.dental_plan, sibling.card_number, sibling.name, sibling.sex) == (plan, "777", "Rita Inventada", "F")
    assert (patient.dental_plan, patient.card_number) == (None, "000")


def test_matched_read_can_be_saved_to_another_patient(api, conversation, matched, patient, plan):
    other = Patient.objects.create(name="Bia Ficção", phone="+5511900001111", sex="F")

    response = api.post(f"/api/card-reads/{matched.id}/save/", {"patient_id": other.id})

    assert (response.json()["patient"]["id"], response.json()["patient"]["birth_date"]) == (other.id, "2015-04-03")
    other.refresh_from_db()
    patient.refresh_from_db()
    assert (other.name, other.sex, other.dental_plan, other.card_number) == ("Bia Ficção", "F", plan, "987654321")
    assert (patient.dental_plan, patient.card_number, patient.birth_date) == (None, "000", date(1980, 1, 1))
    matched.refresh_from_db()
    assert (matched.patient, matched.status) == (other, Status.SAVED)


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({"patient_id": 999999}, "unknown_patient"),
        ({"patient_id": "abc"}, "invalid_request"),
        ({"new_patient": {"sex": "X"}}, "invalid_request"),
        ({"new_patient": {}}, "invalid_request"),
        ({"patient_id": 1, "new_patient": {"sex": "F"}}, "invalid_request"),
    ],
)
def test_save_refuses_a_bad_choice(api, matched, patient, body, code):
    response = api.post(f"/api/card-reads/{matched.id}/save/", body)

    assert (response.status_code, response.json()["code"]) == (400, code)
    matched.refresh_from_db()
    patient.refresh_from_db()
    assert (matched.status, matched.patient, patient.dental_plan) == (Status.PENDING, patient, None)
    assert Patient.objects.count() == 1


def test_choice_still_refused_for_unknown_plan(api, new_read, patient):
    CardRead.objects.filter(pk=new_read.pk).update(plan_name="outra", dental_plan=None)
    url = f"/api/card-reads/{new_read.id}/save/"

    assert api.post(url, {"new_patient": {"sex": "M"}}).json()["code"] == "unknown_plan"
    assert api.post(url, {"patient_id": patient.id}).json()["code"] == "unknown_plan"
    assert Patient.objects.count() == 1


@pytest.mark.parametrize(
    "change",
    [{"match_kind": Match.TIE}, {"match_kind": Match.NEW, "beneficiary_name": ""}, {}],
)
def test_unknown_plan_is_the_blocked_reason_before_picking(api, conversation, change):
    read = make_read(conversation, **{"plan_name": "outra", "beneficiary_name": "Lia Inventada", **change})

    payload = api.get(f"/api/conversations/{conversation.id}/messages/").json()[0]["card_read"]

    assert payload["save_blocked_reason"] == "Convênio não cadastrado."
    assert api.post(f"/api/card-reads/{read.id}/save/", {}).json()["code"] == "unknown_plan"


def test_other_plan_sentinel_is_never_a_registered_plan(api, conversation, matched, patient, plan):
    sentinel = DentalPlan.objects.create(name="outra")
    CardRead.objects.filter(pk=matched.pk).update(plan_name="outra", dental_plan=sentinel)
    url = f"/api/card-reads/{matched.id}/save/"

    payload = api.get(f"/api/conversations/{conversation.id}/messages/").json()[0]["card_read"]

    assert payload["save_blocked_reason"] == "Convênio não cadastrado."
    assert api.post(url, {}).json()["code"] == "unknown_plan"
    assert api.post(url, {"patient_id": patient.id}).json()["code"] == "unknown_plan"
    assert api.post(url, {"values": {"dental_plan_id": plan.id}}).status_code == 200
    patient.refresh_from_db()
    assert patient.dental_plan == plan


def test_edited_values_are_saved_to_patient_and_read(api, matched, patient):
    other_plan = DentalPlan.objects.create(name="Outro Plano Inventado")
    values = {"dental_plan_id": other_plan.id, "card_number": "111-222", "birth_date": "2014-01-02"}

    response = api.post(f"/api/card-reads/{matched.id}/save/", {"values": values})

    assert response.status_code == 200
    assert (response.json()["dental_plan"]["id"], response.json()["card_number"]) == (other_plan.id, "111-222")
    patient.refresh_from_db()
    assert (patient.dental_plan, patient.card_number, patient.birth_date) == (other_plan, "111-222", date(2014, 1, 2))
    matched.refresh_from_db()
    assert (matched.dental_plan, matched.card_number, matched.birth_date) == (other_plan, "111-222", date(2014, 1, 2))


@pytest.mark.parametrize(
    ("values", "detail"),
    [
        ({"card_number": "9" * 51}, "Carteirinha:"),
        ({"birth_date": "2099-01-01"}, "Nascimento: A data de nascimento não pode ser no futuro."),
        ({"dental_plan_id": 999999}, "Convênio:"),
    ],
)
def test_edited_values_are_checked_like_the_patient_form(api, matched, patient, values, detail):
    response = api.post(f"/api/card-reads/{matched.id}/save/", {"values": values})

    assert (response.status_code, response.json()["code"]) == (400, "invalid_values")
    assert response.json()["detail"].startswith(detail)
    matched.refresh_from_db()
    patient.refresh_from_db()
    assert (matched.status, patient.card_number) == (Status.PENDING, "000")


def test_other_plan_saves_once_a_plan_is_picked(api, new_read, plan):
    CardRead.objects.filter(pk=new_read.pk).update(plan_name="outra", dental_plan=None, plan_text_read="ODONTO X")
    url = f"/api/card-reads/{new_read.id}/save/"
    body = {"new_patient": {"sex": "M"}, "values": {"dental_plan_id": plan.id}}

    response = api.post(url, body)

    assert response.status_code == 200
    assert Patient.objects.get(name="Caio Exemplo Fictício").dental_plan == plan
    assert response.json()["plan_text_read"] == "ODONTO X"


def test_plan_created_from_the_card_keeps_names_unique_ignoring_case(api, plan):
    response = api.post("/api/dental-plans/", {"name": "PLANO inventado"})

    assert response.status_code == 400
    assert response.json() == {"name": ["Já existe um convênio com este nome."]}


def test_payload_has_current_values_and_warnings(api, conversation, matched, patient, plan, sibling):
    Patient.objects.filter(pk=sibling.pk).update(dental_plan=plan, card_number="42")
    tie = make_read(
        conversation, "IMG2", match_kind=Match.TIE, expiry=timezone.localdate() - timedelta(days=1), plan_name="outra"
    )
    tie.candidates.add(sibling)

    messages = api.get(f"/api/conversations/{conversation.id}/messages/").json()
    read, tie_read = messages[0]["card_read"], messages[1]["card_read"]

    assert (read["patient"]["dental_plan"], read["patient"]["card_number"]) == (None, "000")
    assert tie_read["candidates"][0]["dental_plan"] == {"id": plan.id, "name": "Plano Inventado"}
    assert tie_read["candidates"][0]["card_number"] == "42"
    assert (read["expired"], tie_read["expired"]) == (False, True)
    assert tie_read["unreadable"] == ["plan", "card_number", "beneficiary_name", "birth_date"]


def test_expired_card_can_still_be_saved(api, matched, patient, plan):
    CardRead.objects.filter(pk=matched.pk).update(expiry=timezone.localdate() - timedelta(days=1))
    assert api.get(f"/api/conversations/{matched.message.conversation_id}/messages/").json()[0]["card_read"]["expired"]

    response = api.post(f"/api/card-reads/{matched.id}/save/", {})

    assert (response.status_code, response.json()["status"], response.json()["expired"]) == (200, "saved", True)
    patient.refresh_from_db()
    assert (patient.dental_plan, patient.card_number) == (plan, "987654321")


@pytest.fixture
def ai_on(settings, s3):
    settings.AI_BASE_URL, settings.AI_MODEL, settings.AI_MODEL_VISION = "http://ai.test/v1", "m", "vl"


@pytest.fixture
def failed(conversation, s3):
    read = make_read(conversation, status=Status.FAILED, error="AIUnavailableError", attempts=1)
    read.photo_key = f"card-photos/{read.message_id}"
    read.save()
    s3.put_object(Bucket=BUCKET, Key=read.photo_key, Body=PHOTO, ContentType="image/jpeg")
    return read


@pytest.fixture
def queued(monkeypatch):
    calls: list[tuple[int, str]] = []
    monkeypatch.setattr(card_tasks.read_insurance_card, "delay", lambda *args: calls.append(args))
    return calls


def _thread_read(api, conversation):
    return api.get(f"/api/conversations/{conversation.id}/messages/").json()[0]["card_read"]


def test_retry_queues_a_failed_read_at_high_priority_once(
    api, ai_on, conversation, failed, queued, django_capture_on_commit_callbacks
):
    before = _thread_read(api, conversation)
    assert (before["retry_available"], before["retrying"]) == (True, False)
    url = f"/api/card-reads/{failed.id}/retry/"

    with django_capture_on_commit_callbacks(execute=True):
        response = api.post(url, {})
        again = api.post(url, {})  # a double tap queues nothing more

    assert (response.status_code, again.status_code) == (202, 202)
    assert (response.json()["status"], response.json()["retrying"], response.json()["retry_available"]) == (
        "failed",
        True,
        False,
    )
    assert queued == [(failed.message_id, "high")]


def test_retry_run_that_is_skipped_or_cannot_be_queued_shows_the_failure_again(
    api, ai_on, settings, conversation, failed, monkeypatch, django_capture_on_commit_callbacks
):
    def broker_down(*_args):
        raise OperationalError("broker down")

    monkeypatch.setattr(card_tasks.read_insurance_card, "delay", broker_down)
    with django_capture_on_commit_callbacks(execute=True):
        assert api.post(f"/api/card-reads/{failed.id}/retry/", {}).status_code == 202
    assert _thread_read(api, conversation)["retry_available"] is True

    CardRead.objects.filter(pk=failed.pk).update(retrying=True)
    settings.AI_BASE_URL = ""  # AI switched off before the queued run starts
    assert card_tasks.read_insurance_card.apply(args=(failed.message_id, "high")).get() == "skipped"
    failed.refresh_from_db()
    assert (failed.status, failed.retrying) == (Status.FAILED, False)


def test_a_lost_retry_run_can_be_retried_again(api, ai_on, conversation, failed, queued):
    # The worker restarted mid-run, so nothing cleared the flag.
    queued_a_while_ago = timezone.now() - timedelta(minutes=29)
    CardRead.objects.filter(pk=failed.pk).update(retrying=True, updated_at=queued_a_while_ago)
    assert _thread_read(api, conversation)["retrying"] is True  # still waiting behind a backlog
    stale = timezone.now() - timedelta(minutes=31)
    CardRead.objects.filter(pk=failed.pk).update(retrying=True, updated_at=stale)
    read = _thread_read(api, conversation)
    assert (read["retrying"], read["retry_available"]) == (False, True)

    response = api.post(f"/api/card-reads/{failed.id}/retry/", {})

    assert (response.status_code, response.json()["retrying"]) == (202, True)


@pytest.mark.parametrize(
    ("change", "status_code", "code"),
    [
        ({"status": Status.PENDING}, 409, "not_failed"),
        ({"photo_key": ""}, 400, "photo_expired"),
        ({"photo_key": "card-photos/gone"}, 400, "photo_expired"),
    ],
)
def test_retry_refused_when_not_failed_or_photo_expired(api, ai_on, failed, queued, change, status_code, code):
    CardRead.objects.filter(pk=failed.pk).update(**change)

    response = api.post(f"/api/card-reads/{failed.id}/retry/", {})

    assert (response.status_code, response.json()["code"]) == (status_code, code)
    assert response.json()["detail"]
    assert queued == []


def test_retry_refused_in_a_muted_chat(api, ai_on, conversation, failed, queued):
    Conversation.objects.filter(pk=conversation.pk).update(muted=True)
    assert api.post(f"/api/card-reads/{failed.id}/retry/", {}).json()["code"] == "muted"
    assert queued == []


def test_ai_off_hides_retry_and_refuses_it_without_errors(api, conversation, failed, queued, settings):
    settings.AI_BASE_URL = ""

    read = _thread_read(api, conversation)
    response = api.post(f"/api/card-reads/{failed.id}/retry/", {})

    assert (read["status"], read["retry_available"]) == ("failed", False)
    assert (response.status_code, response.json()["code"]) == (400, "card_reading_off")
    assert queued == []


def test_retry_needs_auth(client, failed):
    assert client.post(f"/api/card-reads/{failed.id}/retry/").status_code == 401


def _awaiting(api):
    count = api.get("/api/conversations/summary/").json()["awaiting_reply_count"]
    listed = api.get("/api/conversations/?filter=awaiting_reply").json()
    return count, [(c["id"], c["awaiting_reply"]) for c in listed]


@pytest.mark.parametrize("review", ["save", "ignore"])
def test_pending_card_read_keeps_the_chat_awaiting_reply_until_reviewed(api, conversation, matched, review):
    assert conversation.awaiting_reply is False
    assert _awaiting(api) == (1, [(conversation.id, True)])
    assert api.get("/api/conversations/").json()[0]["awaiting_reply"] is True

    assert api.post(f"/api/card-reads/{matched.id}/{review}/", {}).status_code == 200

    assert _awaiting(api) == (0, [])


def test_auto_saved_failed_and_muted_card_reads_do_not_count(api, conversation, plan):
    make_read(conversation, "IMG_AUTO", status=Status.SAVED, auto_saved=True, dental_plan=plan)
    make_read(conversation, "IMG_FAILED", status=Status.FAILED)
    muted = Conversation.objects.create(remote_jid="5511911112222@s.whatsapp.net", phone="+5511911112222", muted=True)
    make_read(muted, "IMG_MUTED", dental_plan=plan)

    assert _awaiting(api) == (0, [])
    assert api.get(f"/api/conversations/{muted.id}/").json()["awaiting_reply"] is False
