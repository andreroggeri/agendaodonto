import datetime

import pytest
from django.utils import timezone

from dental_plans.models import DentalPlan
from patients.models import Patient

pytestmark = pytest.mark.django_db

LIST_URL = "/api/patients/"


def detail_url(patient):
    return f"{LIST_URL}{patient.pk}/"


def make_patient(name="Paciente Teste", phone="+5511900000000", sex="F", **extra):
    return Patient.objects.create(name=name, phone=phone, sex=sex, **extra)


def results(response):
    return response.json()["results"]


def names(response):
    return [patient["name"] for patient in results(response)]


class TestList:
    def test_lists_patients_ordered_by_name(self, api):
        make_patient(name="Paciente Zeta")
        make_patient(name="paciente alfa")
        make_patient(name="Paciente Beta")

        response = api.get(LIST_URL)

        assert response.status_code == 200
        assert names(response) == ["paciente alfa", "Paciente Beta", "Paciente Zeta"]

    def test_each_patient_has_its_fields_and_plan_name(self, api):
        plan = DentalPlan.objects.create(name="Plano Teste")
        patient = make_patient(dental_plan=plan, card_number="000123")

        response = api.get(LIST_URL)

        assert results(response) == [
            {
                "id": patient.pk,
                "name": "Paciente Teste",
                "phone": "+5511900000000",
                "sex": "F",
                "dental_plan": plan.pk,
                "dental_plan_name": "Plano Teste",
                "card_number": "000123",
                "birth_date": None,
            }
        ]

    def test_patient_without_plan_has_null_plan(self, api):
        make_patient()

        patient = results(api.get(LIST_URL))[0]

        assert patient["dental_plan"] is None
        assert patient["dental_plan_name"] is None
        assert patient["card_number"] == ""

    def test_is_paginated(self, api):
        for i in range(3):
            make_patient(name=f"Paciente {i}")

        response = api.get(f"{LIST_URL}?page_size=2")

        body = response.json()
        assert body["count"] == 3
        assert len(body["results"]) == 2
        assert body["next"] is not None


class TestSearch:
    def test_by_name_ignoring_case(self, api):
        make_patient(name="Paciente Teste")
        make_patient(name="Outra Pessoa")

        assert names(api.get(f"{LIST_URL}?search=teste")) == ["Paciente Teste"]

    @pytest.mark.parametrize(
        ("stored", "query"), [("José Teste", "jose"), ("Jose Teste", "josé"), ("Conceição Teste", "CONCEICAO")]
    )
    def test_by_name_ignoring_accents(self, api, stored, query):
        make_patient(name=stored)
        make_patient(name="Outra Pessoa")

        assert names(api.get(f"{LIST_URL}?search={query}")) == [stored]

    def test_by_phone_digits_in_any_format(self, api):
        make_patient(name="Paciente Um", phone="+5511912345678")
        make_patient(name="Paciente Dois", phone="+5511900000000")

        assert names(api.get(f"{LIST_URL}?search=91234-5678")) == ["Paciente Um"]
        assert names(api.get(f"{LIST_URL}?search=(11) 9123")) == ["Paciente Um"]

    def test_by_card_number(self, api):
        make_patient(name="Paciente Um", card_number="ABC-999")
        make_patient(name="Paciente Dois", card_number="XYZ-111")

        assert names(api.get(f"{LIST_URL}?search=abc-9")) == ["Paciente Um"]

    @pytest.mark.parametrize("query", ["zzz", "9", "55"])
    def test_few_or_no_digits_do_not_match_every_phone(self, api, query):
        make_patient(name="Paciente Um", phone="+5511900000000")

        assert names(api.get(f"{LIST_URL}?search={query}")) == []


class TestFilter:
    def test_by_dental_plan(self, api):
        plan = DentalPlan.objects.create(name="Plano Teste")
        make_patient(name="Paciente Com Plano", dental_plan=plan)
        make_patient(name="Paciente Sem Plano")

        assert names(api.get(f"{LIST_URL}?dental_plan={plan.pk}")) == ["Paciente Com Plano"]


class TestCreate:
    def test_creates_a_patient(self, api):
        plan = DentalPlan.objects.create(name="Plano Teste")

        response = api.post(
            LIST_URL,
            {
                "name": "  Paciente Teste ",
                "phone": "11900000000",
                "sex": "M",
                "dental_plan": plan.pk,
                "card_number": "123",
            },
        )

        assert response.status_code == 201
        patient = Patient.objects.get()
        assert (patient.name, patient.phone, patient.sex, patient.dental_plan, patient.card_number) == (
            "Paciente Teste",
            "+5511900000000",
            "M",
            plan,
            "123",
        )
        assert response.json()["dental_plan_name"] == "Plano Teste"

    def test_plan_and_card_number_are_optional(self, api):
        response = api.post(LIST_URL, {"name": "Paciente Teste", "phone": "11900000000", "sex": "F"})

        assert response.status_code == 201
        assert Patient.objects.get().dental_plan is None

    @pytest.mark.parametrize(
        "phone",
        ["(11) 91234-5678", "11 91234 5678", "+55 11 91234-5678", "5511912345678", "011912345678"],
    )
    def test_phone_is_stored_in_e164(self, api, phone):
        response = api.post(LIST_URL, {"name": "Paciente Teste", "phone": phone, "sex": "F"})

        assert response.status_code == 201
        assert response.json()["phone"] == "+5511912345678"

    def test_landline_is_accepted(self, api):
        response = api.post(LIST_URL, {"name": "Paciente Teste", "phone": "(11) 3000-0000", "sex": "F"})

        assert response.status_code == 201
        assert response.json()["phone"] == "+551130000000"

    @pytest.mark.parametrize("phone", ["123", "abc", "(11) 1234", "+1 555"])
    def test_invalid_phone_is_a_field_error(self, api, phone):
        response = api.post(LIST_URL, {"name": "Paciente Teste", "phone": phone, "sex": "F"})

        assert response.status_code == 400
        assert response.json() == {"phone": ["Telefone inválido. Use DDD e número, ex.: (11) 91234-5678."]}
        assert not Patient.objects.exists()

    def test_same_phone_on_several_patients_is_allowed(self, api):
        make_patient(phone="+5511900000000")

        response = api.post(LIST_URL, {"name": "Paciente Dois", "phone": "11900000000", "sex": "M"})

        assert response.status_code == 201

    @pytest.mark.parametrize("field", ["name", "phone", "sex"])
    def test_required_fields(self, api, field):
        data = {"name": "Paciente Teste", "phone": "11900000000", "sex": "F"}
        del data[field]

        response = api.post(LIST_URL, data)

        assert response.status_code == 400
        assert list(response.json()) == [field]

    def test_unknown_sex_is_rejected(self, api):
        response = api.post(LIST_URL, {"name": "Paciente Teste", "phone": "11900000000", "sex": "X"})

        assert response.status_code == 400
        assert list(response.json()) == ["sex"]

    def test_unknown_plan_is_rejected(self, api):
        response = api.post(
            LIST_URL, {"name": "Paciente Teste", "phone": "11900000000", "sex": "F", "dental_plan": 999}
        )

        assert response.status_code == 400
        assert list(response.json()) == ["dental_plan"]


class TestBirthDate:
    def test_is_read_as_an_iso_date(self, api):
        make_patient(birth_date=datetime.date(1990, 5, 17))

        assert results(api.get(LIST_URL))[0]["birth_date"] == "1990-05-17"

    def test_is_optional(self, api):
        response = api.post(LIST_URL, {"name": "Paciente Teste", "phone": "11900000000", "sex": "F"})

        assert response.status_code == 201
        assert response.json()["birth_date"] is None
        assert Patient.objects.get().birth_date is None

    def test_is_saved_on_create(self, api):
        response = api.post(
            LIST_URL, {"name": "Paciente Teste", "phone": "11900000000", "sex": "F", "birth_date": "1990-05-17"}
        )

        assert response.status_code == 201
        assert Patient.objects.get().birth_date == datetime.date(1990, 5, 17)

    def test_patch_sets_and_clears_it(self, api):
        patient = make_patient()

        assert api.patch(detail_url(patient), {"birth_date": "1990-05-17"}).status_code == 200
        patient.refresh_from_db()
        assert patient.birth_date == datetime.date(1990, 5, 17)

        assert api.patch(detail_url(patient), {"birth_date": None}).status_code == 200
        patient.refresh_from_db()
        assert patient.birth_date is None

    def test_today_is_accepted(self, api):
        today = timezone.localdate()

        response = api.patch(detail_url(make_patient()), {"birth_date": today.isoformat()})

        assert response.status_code == 200
        assert response.json()["birth_date"] == today.isoformat()

    def test_future_date_is_a_field_error(self, api):
        patient = make_patient()
        tomorrow = timezone.localdate() + datetime.timedelta(days=1)

        response = api.patch(detail_url(patient), {"birth_date": tomorrow.isoformat()})

        assert response.status_code == 400
        assert response.json() == {"birth_date": ["A data de nascimento não pode ser no futuro."]}
        patient.refresh_from_db()
        assert patient.birth_date is None


class TestUpdate:
    def test_patch_changes_fields_and_normalizes_phone(self, api):
        patient = make_patient()
        plan = DentalPlan.objects.create(name="Plano Teste")

        response = api.patch(detail_url(patient), {"phone": "(11) 91234-5678", "dental_plan": plan.pk})

        assert response.status_code == 200
        patient.refresh_from_db()
        assert patient.phone == "+5511912345678"
        assert patient.dental_plan == plan

    def test_patch_can_clear_the_plan(self, api):
        patient = make_patient(dental_plan=DentalPlan.objects.create(name="Plano Teste"))

        response = api.patch(detail_url(patient), {"dental_plan": None})

        assert response.status_code == 200
        patient.refresh_from_db()
        assert patient.dental_plan is None

    def test_invalid_phone_is_a_field_error(self, api):
        patient = make_patient()

        response = api.patch(detail_url(patient), {"phone": "123"})

        assert response.status_code == 400
        assert list(response.json()) == ["phone"]

    def test_unknown_patient_is_404(self, api):
        assert api.get(f"{LIST_URL}999/").status_code == 404


def test_patients_are_not_deleted_through_the_api(api):
    patient = make_patient()

    assert api.delete(detail_url(patient)).status_code == 405
    assert Patient.objects.exists()


def test_database_keeps_a_raw_phone(api):
    # The legacy import stores numbers it cannot parse as they are.
    patient = make_patient(phone="(11) 1234")

    assert results(api.get(LIST_URL))[0]["phone"] == "(11) 1234"
    patient.refresh_from_db()
    assert patient.phone == "(11) 1234"


class TestAuth:
    def test_list_without_header_is_rejected(self, client):
        assert client.get(LIST_URL).status_code == 401

    def test_create_without_header_is_rejected(self, client):
        response = client.post(
            LIST_URL, {"name": "Paciente Teste", "phone": "11900000000", "sex": "F"}, content_type="application/json"
        )

        assert response.status_code == 401
        assert not Patient.objects.exists()

    def test_any_user_sees_the_shared_patients(self, client, as_other_user):
        make_patient(name="Paciente Teste")

        response = client.get(LIST_URL, headers=as_other_user)

        assert response.status_code == 200
        assert names(response) == ["Paciente Teste"]
