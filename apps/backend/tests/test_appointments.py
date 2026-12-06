from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from django.db.models import ProtectedError

from appointments.models import Appointment
from dental_plans.models import DentalPlan
from patients.models import Patient

pytestmark = pytest.mark.django_db

LIST_URL = "/api/appointments/"
SP = ZoneInfo("America/Sao_Paulo")


def at(day, hour, minute=0):
    """A time in the practice's timezone, on a day of December 2026."""
    return datetime(2026, 12, day, hour, minute, tzinfo=SP)


def detail_url(appointment):
    return f"{LIST_URL}{appointment.pk}/"


def make_patient(name="Paciente Teste", phone="+5511900000000"):
    return Patient.objects.create(name=name, phone=phone, sex="F")


def make_appointment(patient=None, start=None, **extra):
    return Appointment.objects.create(patient=patient or make_patient(), start=start or at(1, 9), **extra)


def ids(response):
    return [appointment["id"] for appointment in response.json()]


class TestList:
    def test_lists_appointments_by_start_with_patient_name_and_phone(self, api):
        patient = make_patient(name="Paciente Alfa", phone="+5511911112222")
        late = make_appointment(patient, at(1, 15))
        early = make_appointment(patient, at(1, 8, 30), duration=60, status="confirmed")

        response = api.get(LIST_URL)

        assert response.status_code == 200
        assert ids(response) == [early.pk, late.pk]
        assert response.json()[0] == {
            "id": early.pk,
            "patient": patient.pk,
            "patient_name": "Paciente Alfa",
            "patient_phone": "+5511911112222",
            "patient_dental_plan_name": None,
            "start": "2026-12-01T08:30:00-03:00",
            "duration": 60,
            "status": "confirmed",
            "reminders": [],
        }

    def test_includes_the_patients_dental_plan_name(self, api):
        patient = make_patient()
        patient.dental_plan = DentalPlan.objects.create(name="Plano Teste")
        patient.save()
        make_appointment(patient)

        assert api.get(LIST_URL).json()[0]["patient_dental_plan_name"] == "Plano Teste"

    def test_is_not_paginated(self, api):
        make_appointment()

        assert isinstance(api.get(LIST_URL).json(), list)

    def test_date_range_includes_the_start_and_excludes_the_end(self, api):
        patient = make_patient()
        before = make_appointment(patient, at(6, 23, 59))
        first = make_appointment(patient, at(7, 0))
        last = make_appointment(patient, at(13, 23, 59))
        after = make_appointment(patient, at(14, 0))

        response = api.get(f"{LIST_URL}?start__gte=2026-12-07T00:00:00-03:00&start__lt=2026-12-14T00:00:00-03:00")

        assert ids(response) == [first.pk, last.pk]
        assert before.pk not in ids(response)
        assert after.pk not in ids(response)

    def test_date_range_accepts_utc_times(self, api):
        appointment = make_appointment(start=at(7, 22))  # 01:00 UTC on the 8th

        response = api.get(f"{LIST_URL}?start__gte=2026-12-08T00:00:00Z&start__lt=2026-12-08T03:00:00Z")

        assert ids(response) == [appointment.pk]

    def test_by_patient(self, api):
        mine = make_appointment(make_patient(name="Paciente Alfa"))
        make_appointment(make_patient(name="Paciente Beta"))

        assert ids(api.get(f"{LIST_URL}?patient={mine.patient_id}")) == [mine.pk]

    def test_bad_date_is_a_400(self, api):
        assert api.get(f"{LIST_URL}?start__gte=amanha").status_code == 400


class TestCreate:
    def test_creates_a_pending_appointment(self, api):
        patient = make_patient()

        response = api.post(LIST_URL, {"patient": patient.pk, "start": "2026-12-01T09:00:00-03:00", "duration": 45})

        assert response.status_code == 201
        appointment = Appointment.objects.get()
        assert appointment.start == at(1, 9)
        assert appointment.duration == 45
        assert appointment.status == "pending"
        assert response.json()["patient_name"] == "Paciente Teste"

    def test_duration_defaults_to_30_minutes(self, api):
        response = api.post(LIST_URL, {"patient": make_patient().pk, "start": "2026-12-01T09:00:00-03:00"})

        assert response.json()["duration"] == 30

    def test_overlapping_appointments_are_allowed(self, api):
        existing = make_appointment(start=at(1, 9), duration=60)

        response = api.post(LIST_URL, {"patient": existing.patient_id, "start": "2026-12-01T09:30:00-03:00"})

        assert response.status_code == 201

    @pytest.mark.parametrize("field", ["patient", "start"])
    def test_required_fields(self, api, field):
        data = {"patient": make_patient().pk, "start": "2026-12-01T09:00:00-03:00"}
        del data[field]

        response = api.post(LIST_URL, data)

        assert response.status_code == 400
        assert field in response.json()

    @pytest.mark.parametrize("duration", [0, 4, 481])
    def test_duration_out_of_range_is_a_field_error(self, api, duration):
        response = api.post(
            LIST_URL, {"patient": make_patient().pk, "start": "2026-12-01T09:00:00-03:00", "duration": duration}
        )

        assert response.status_code == 400
        assert "duration" in response.json()

    def test_unknown_patient_is_a_field_error(self, api):
        response = api.post(LIST_URL, {"patient": 999, "start": "2026-12-01T09:00:00-03:00"})

        assert response.status_code == 400
        assert "patient" in response.json()

    def test_unknown_status_is_a_field_error(self, api):
        response = api.post(
            LIST_URL, {"patient": make_patient().pk, "start": "2026-12-01T09:00:00-03:00", "status": "done"}
        )

        assert response.status_code == 400
        assert "status" in response.json()

    def test_patient_name_and_phone_are_read_only(self, api):
        patient = make_patient()

        api.post(
            LIST_URL,
            {"patient": patient.pk, "start": "2026-12-01T09:00:00-03:00", "patient_name": "Outro Nome"},
        )

        patient.refresh_from_db()
        assert patient.name == "Paciente Teste"


class TestUpdate:
    @pytest.mark.parametrize("status", ["confirmed", "no_show", "cancelled", "pending"])
    def test_patch_sets_the_status(self, api, status):
        appointment = make_appointment(status="confirmed" if status == "pending" else "pending")

        response = api.patch(detail_url(appointment), {"status": status})

        assert response.status_code == 200
        appointment.refresh_from_db()
        assert appointment.status == status

    def test_patch_moves_and_resizes(self, api):
        appointment = make_appointment(start=at(1, 9), duration=30)

        response = api.patch(detail_url(appointment), {"start": "2026-12-02T14:15:00-03:00", "duration": 90})

        assert response.status_code == 200
        appointment.refresh_from_db()
        assert appointment.start == at(2, 14, 15)
        assert appointment.duration == 90

    def test_patch_changes_the_patient(self, api):
        appointment = make_appointment()
        other = make_patient(name="Paciente Beta")

        response = api.patch(detail_url(appointment), {"patient": other.pk})

        assert response.json()["patient_name"] == "Paciente Beta"

    def test_unknown_appointment_is_404(self, api):
        assert api.patch(f"{LIST_URL}999/", {"status": "confirmed"}).status_code == 404


def test_appointments_are_not_deleted_through_the_api(api):
    appointment = make_appointment()

    assert api.delete(detail_url(appointment)).status_code == 405
    assert Appointment.objects.filter(pk=appointment.pk).exists()


def test_a_patient_with_appointments_is_not_deleted():
    appointment = make_appointment()

    with pytest.raises(ProtectedError):
        appointment.patient.delete()


class TestAuth:
    def test_list_without_header_is_rejected(self, client):
        assert client.get(LIST_URL).status_code == 401

    def test_any_user_sees_the_shared_appointments(self, client, as_other_user):
        appointment = make_appointment()

        response = client.get(LIST_URL, headers=as_other_user)

        assert response.status_code == 200
        assert ids(response) == [appointment.pk]


class TestAdmin:
    def test_lists_appointments(self, client, as_dentist):
        make_appointment()

        assert client.get("/admin/appointments/appointment/", headers=as_dentist).status_code == 200

    def test_cannot_add_or_change(self, client, as_dentist):
        appointment = make_appointment()

        assert client.get("/admin/appointments/appointment/add/", headers=as_dentist).status_code == 403
        response = client.post(
            f"/admin/appointments/appointment/{appointment.pk}/change/", {"status": "cancelled"}, headers=as_dentist
        )
        assert response.status_code == 403
        appointment.refresh_from_db()
        assert appointment.status == "pending"
