from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock

import pytest
import requests
import responses
from django.utils import timezone

from appointments.models import Appointment
from conversations.models import ChatMessage, Conversation
from core import messaging
from core.messaging import MessagingError, MessagingMaybeSent, MessagingUnavailable, SendResult, SendStatus
from dental_plans.models import DentalPlan
from patients.models import Patient

pytestmark = pytest.mark.django_db

BASE_URL = "/api/conversations/"


def iso(dt: datetime) -> str:
    return timezone.localtime(dt).isoformat()


def appt_json(appt: Appointment) -> dict[str, object]:
    return {"id": appt.id, "start": iso(appt.start), "duration": appt.duration, "status": appt.status}


def make_conv(suffix: str, **kwargs: object) -> Conversation:
    jid, phone, name = f"55119999{suffix}@s.whatsapp.net", f"+55119999{suffix}", f"Contato {suffix}"
    return Conversation.objects.create(**{"remote_jid": jid, "phone": phone, "push_name": name, **kwargs})


def make_msg(conv: Conversation, external_id: str, **kwargs: object) -> ChatMessage:
    base = {"conversation": conv, "external_id": external_id, "from_me": False, "type": "conversation", "text": "Olá!"}
    return ChatMessage.objects.create(
        **{**base, "source": ChatMessage.Source.LIVE, "timestamp": datetime(2026, 12, 6, 12, 0, tzinfo=UTC), **kwargs}
    )


def test_auth_required_for_all_inbox_endpoints(client, api, with_service_token):
    c = make_conv("0001")
    cases = [("get", ""), ("get", "summary/"), ("get", f"{c.id}/"), ("patch", f"{c.id}/"), ("get", f"{c.id}/messages/")]
    for method, suffix in [*cases, ("post", f"{c.id}/messages/")]:
        assert getattr(client, method)(f"{BASE_URL}{suffix}").status_code == 401
        assert getattr(client, method)(f"{BASE_URL}{suffix}", headers=with_service_token).status_code == 401
    assert (api.get(BASE_URL).status_code, api.get(f"{BASE_URL}summary/").status_code) == (200, 200)


def test_list_ordering_filters_and_summary(api):
    t1, t2, t3 = (datetime(2026, 12, 6, h, 0, tzinfo=UTC) for h in (10, 12, 14))
    answered_new = make_conv("1001", awaiting_reply=False, last_message_at=t3)
    answered_null = make_conv("1002", awaiting_reply=False, last_message_at=None)
    waiting_old = make_conv("1003", awaiting_reply=True, last_message_at=t1)
    waiting_new = make_conv("1004", awaiting_reply=True, last_message_at=t2)
    muted = make_conv("1005", muted=True, awaiting_reply=True, last_message_at=t3)

    expected_all = [waiting_new.id, waiting_old.id, answered_new.id, answered_null.id]
    assert [c["id"] for c in api.get(BASE_URL).json()] == expected_all
    assert [c["id"] for c in api.get(f"{BASE_URL}?filter=all").json()] == expected_all
    assert [c["id"] for c in api.get(f"{BASE_URL}?filter=awaiting_reply").json()] == [waiting_new.id, waiting_old.id]
    assert [c["id"] for c in api.get(f"{BASE_URL}?filter=muted").json()] == [muted.id]
    assert api.get(f"{BASE_URL}?filter=invalido").status_code == 400
    assert api.get(f"{BASE_URL}summary/").json() == {"awaiting_reply_count": 2}


def test_search_and_patient_id_filter(api):
    jose_conv = make_conv("2001", phone="+5511987654321", push_name="Zé WhatsApp")
    maria_conv = make_conv("2002", phone="+5511911112222", push_name="Maria Álvares")
    muted_conv = make_conv("2004", phone="+5511933334444", push_name="Carlos Silenciado", muted=True)
    make_conv("2003", remote_jid="998877@lid", phone="", push_name="LID Sem Telefone")
    jose = Patient.objects.create(name="José Antônio", phone="+5511987654321", sex="M")
    carlos = Patient.objects.create(name="Carlos Silenciado", phone="+5511933334444", sex="M")
    no_phone = Patient.objects.create(name="José Sem Telefone", phone="", sex="M")

    assert [c["id"] for c in api.get(f"{BASE_URL}?search=jose").json()] == [jose_conv.id]
    assert [c["id"] for c in api.get(f"{BASE_URL}?search=alvares").json()] == [maria_conv.id]
    assert [c["id"] for c in api.get(f"{BASE_URL}?search=(11) 98765-4321").json()] == [jose_conv.id]
    assert [c["id"] for c in api.get(f"{BASE_URL}?patient_id={jose.id}").json()] == [jose_conv.id]
    assert [c["id"] for c in api.get(f"{BASE_URL}?patient_id={carlos.id}").json()] == [muted_conv.id]
    assert api.get(f"{BASE_URL}?patient_id={carlos.id}&filter=all").json() == []
    assert api.get(f"{BASE_URL}?patient_id={no_phone.id}").json() == []
    assert api.get(f"{BASE_URL}?patient_id=999999").json() == []


def test_shared_family_enrichment_and_constant_queries(api, django_assert_max_num_queries):
    now = timezone.now()
    plan = DentalPlan.objects.create(name="Amil Dental")
    family = make_conv("3001", phone="+5511977776666", last_message_at=now)
    ana = Patient.objects.create(name="Ana Família", phone=family.phone, sex="F", dental_plan=plan)
    bruno = Patient.objects.create(name="Bruno Família", phone=family.phone, sex="M")
    make_msg(family, "M1", text="Primeira", timestamp=now - timedelta(minutes=10))
    latest = make_msg(
        family, "M2", type="audioMessage", text="", transcript="Posso remarcar?", timestamp=now - timedelta(minutes=1)
    )

    Appointment.objects.create(patient=ana, start=now - timedelta(days=10), duration=30)
    recent = Appointment.objects.create(patient=ana, start=now - timedelta(days=2), duration=45, status="no_show")
    Appointment.objects.create(patient=ana, start=now + timedelta(days=1), duration=30, status="cancelled")
    upcoming = Appointment.objects.create(patient=ana, start=now + timedelta(days=3), duration=60, status="confirmed")
    Appointment.objects.create(patient=ana, start=now + timedelta(days=8), duration=30)

    for idx in range(4):
        other = make_conv(f"310{idx}", last_message_at=now - timedelta(hours=idx + 1))
        make_msg(other, f"OM{idx}", timestamp=now - timedelta(hours=idx + 1))
        extra = Patient.objects.create(name=f"Paciente Extra {idx}", phone=other.phone, sex="F")
        Appointment.objects.create(patient=extra, start=now + timedelta(days=2), duration=30)

    assert api.get(f"{BASE_URL}summary/").status_code == 200  # warm up Remote-Email session
    with django_assert_max_num_queries(10):  # 3 auth + 7 constant inbox queries for 5 conversations
        response = api.get(BASE_URL)
    assert response.status_code == 200

    row = next(item for item in response.json() if item["id"] == family.id)
    expected_msg = {"text": "", "transcript": "Posso remarcar?", "type": "audioMessage", "from_me": False}
    assert row["last_message"] == {**expected_msg, "timestamp": iso(latest.timestamp)}
    assert [(p["id"], p["name"], p["dental_plan_name"]) for p in row["patients"]] == [
        (ana.id, "Ana Família", "Amil Dental"),
        (bruno.id, "Bruno Família", None),
    ]
    ana_data, bruno_data = row["patients"]
    assert (ana_data["next_appointment"], ana_data["recent_appointment"]) == (appt_json(upcoming), appt_json(recent))
    assert (bruno_data["next_appointment"], bruno_data["recent_appointment"]) == (None, None)


def test_retrieve_and_patch_mute_toggle(api):
    conv = make_conv("4001", awaiting_reply=True, muted=False)
    assert api.get(f"{BASE_URL}{conv.id}/").json()["last_message"] is None

    muted = api.patch(f"{BASE_URL}{conv.id}/", {"muted": True})
    assert (muted.status_code, muted.json()["muted"], muted.json()["awaiting_reply"]) == (200, True, False)
    assert api.get(f"{BASE_URL}{conv.id}/").status_code == 200

    unmuted = api.patch(f"{BASE_URL}{conv.id}/", {"muted": False})
    assert (unmuted.status_code, unmuted.json()["muted"], unmuted.json()["awaiting_reply"]) == (200, False, False)


def test_messages_list_and_send_reply_and_error_mapping(api, monkeypatch):
    conv = make_conv("5001", awaiting_reply=True)
    t1, t2 = datetime(2026, 12, 6, 9, 0, tzinfo=UTC), datetime(2026, 12, 6, 9, 5, tzinfo=UTC)
    make_msg(conv, "M2", type="audioMessage", text="", transcript="Áudio transcrito", timestamp=t2)
    make_msg(conv, "M1", from_me=True, text="Lembrete", is_reminder=True, timestamp=t1)

    listed = api.get(f"{BASE_URL}{conv.id}/messages/")
    assert listed.status_code == 200
    assert [(m["external_id"], m["transcript"], m["is_reminder"]) for m in listed.json()] == [
        ("M1", "", True),
        ("M2", "Áudio transcrito", False),
    ]

    mock_send = MagicMock(return_value=SendResult(SendStatus.SENT, message_id="WA_REPLY_1"))
    monkeypatch.setattr(messaging, "send_message", mock_send)

    for bad in ({"text": "   "}, {}):
        blank = api.post(f"{BASE_URL}{conv.id}/messages/", bad)
        assert (blank.status_code, blank.json()["code"], bool(blank.json()["detail"])) == (400, "invalid_reply", True)
    created = api.post(f"{BASE_URL}{conv.id}/messages/", {"text": "Confirmado!"})
    assert (created.status_code, created.json()["external_id"], created.json()["from_me"]) == (201, "WA_REPLY_1", True)
    conv.refresh_from_db()
    assert conv.awaiting_reply is False

    no_phone = make_conv("5002", remote_jid="12345@lid", phone="")
    err = api.post(f"{BASE_URL}{no_phone.id}/messages/", {"text": "Oi"})
    assert (err.status_code, err.json()["code"]) == (400, "invalid_reply")

    mock_send.return_value = SendResult(SendStatus.NO_WHATSAPP)
    err_wa = api.post(f"{BASE_URL}{conv.id}/messages/", {"text": "Oi"})
    assert (err_wa.status_code, err_wa.json()["code"]) == (422, "no_whatsapp")

    for exc, st, code in (
        (MessagingUnavailable("down"), 503, "messaging_unavailable"),
        (MessagingMaybeSent("timeout"), 504, "messaging_timeout"),
        (MessagingError("bad token"), 502, "messaging_error"),
    ):
        mock_send.side_effect = exc
        resp = api.post(f"{BASE_URL}{conv.id}/messages/", {"text": "Oi"})
        assert (resp.status_code, resp.json()["code"], bool(resp.json()["detail"])) == (st, code, True)


def test_send_reply_read_timeout_reports_possibly_sent(api):
    conv = make_conv("6001", awaiting_reply=True)
    with responses.RequestsMock() as mocked:
        mocked.post("http://messaging.test/messages", body=requests.ReadTimeout("read timed out"))
        resp = api.post(f"{BASE_URL}{conv.id}/messages/", {"text": "Oi"})
    assert (resp.status_code, resp.json()["code"]) == (504, "messaging_timeout")
    assert not conv.messages.exists()
