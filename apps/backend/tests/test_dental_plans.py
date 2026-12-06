import pytest

from dental_plans.models import DentalPlan

pytestmark = pytest.mark.django_db

LIST_URL = "/api/dental-plans/"


def detail_url(plan):
    return f"{LIST_URL}{plan.pk}/"


class TestList:
    def test_lists_plans_ordered_by_name(self, api):
        DentalPlan.objects.create(name="Plano Zeta")
        DentalPlan.objects.create(name="plano alfa")
        DentalPlan.objects.create(name="Plano Beta")

        response = api.get(LIST_URL)

        assert response.status_code == 200
        assert [plan["name"] for plan in response.json()] == ["plano alfa", "Plano Beta", "Plano Zeta"]

    def test_each_plan_has_id_and_name(self, api):
        plan = DentalPlan.objects.create(name="Plano Teste")

        response = api.get(LIST_URL)

        assert response.json() == [{"id": plan.pk, "name": "Plano Teste"}]


class TestCreate:
    def test_creates_a_plan(self, api):
        response = api.post(LIST_URL, {"name": "Plano Teste"})

        assert response.status_code == 201
        assert response.json()["name"] == "Plano Teste"
        assert DentalPlan.objects.get().name == "Plano Teste"

    def test_trims_spaces(self, api):
        response = api.post(LIST_URL, {"name": "  Plano Teste  "})

        assert response.status_code == 201
        assert DentalPlan.objects.get().name == "Plano Teste"

    @pytest.mark.parametrize("name", ["", "   "])
    def test_blank_name_is_rejected(self, api, name):
        response = api.post(LIST_URL, {"name": name})

        assert response.status_code == 400
        assert list(response.json()) == ["name"]
        assert not DentalPlan.objects.exists()

    def test_missing_name_is_rejected(self, api):
        response = api.post(LIST_URL, {})

        assert response.status_code == 400
        assert list(response.json()) == ["name"]

    def test_duplicate_name_is_rejected_ignoring_case(self, api):
        DentalPlan.objects.create(name="Plano Teste")

        response = api.post(LIST_URL, {"name": "plano teste"})

        assert response.status_code == 400
        assert response.json() == {"name": ["Já existe um convênio com este nome."]}
        assert DentalPlan.objects.count() == 1


class TestRetrieve:
    def test_returns_the_plan(self, api):
        plan = DentalPlan.objects.create(name="Plano Teste")

        response = api.get(detail_url(plan))

        assert response.status_code == 200
        assert response.json() == {"id": plan.pk, "name": "Plano Teste"}

    def test_unknown_plan_is_404(self, api):
        response = api.get(f"{LIST_URL}999/")

        assert response.status_code == 404


class TestUpdate:
    def test_put_renames(self, api):
        plan = DentalPlan.objects.create(name="Plano Teste")

        response = api.put(detail_url(plan), {"name": "Plano Novo"})

        assert response.status_code == 200
        plan.refresh_from_db()
        assert plan.name == "Plano Novo"

    def test_patch_renames(self, api):
        plan = DentalPlan.objects.create(name="Plano Teste")

        response = api.patch(detail_url(plan), {"name": "Plano Novo"})

        assert response.status_code == 200
        plan.refresh_from_db()
        assert plan.name == "Plano Novo"

    def test_changing_only_the_case_of_its_own_name_is_allowed(self, api):
        plan = DentalPlan.objects.create(name="plano teste")

        response = api.patch(detail_url(plan), {"name": "Plano Teste"})

        assert response.status_code == 200

    def test_rename_to_another_plans_name_is_rejected(self, api):
        DentalPlan.objects.create(name="Plano Teste")
        plan = DentalPlan.objects.create(name="Plano Outro")

        response = api.patch(detail_url(plan), {"name": "PLANO TESTE"})

        assert response.status_code == 400
        assert response.json() == {"name": ["Já existe um convênio com este nome."]}

    def test_blank_name_is_rejected(self, api):
        plan = DentalPlan.objects.create(name="Plano Teste")

        response = api.patch(detail_url(plan), {"name": ""})

        assert response.status_code == 400
        assert list(response.json()) == ["name"]


class TestDelete:
    def test_deletes_the_plan(self, api):
        plan = DentalPlan.objects.create(name="Plano Teste")

        response = api.delete(detail_url(plan))

        assert response.status_code == 204
        assert not DentalPlan.objects.exists()

    def test_plan_with_patients_is_kept(self, api):
        from patients.models import Patient

        plan = DentalPlan.objects.create(name="Plano Teste")
        Patient.objects.create(name="Paciente Teste", phone="+5511900000000", sex="F", dental_plan=plan)

        response = api.delete(detail_url(plan))

        assert response.status_code == 409
        assert response.json() == {
            "detail": "Este convênio tem 1 paciente. Troque o convênio desse paciente antes de excluir."
        }
        assert DentalPlan.objects.exists()
        assert Patient.objects.get().dental_plan == plan

    def test_message_counts_several_patients(self, api):
        from patients.models import Patient

        plan = DentalPlan.objects.create(name="Plano Teste")
        for i in range(2):
            Patient.objects.create(name=f"Paciente {i}", phone="+5511900000000", sex="F", dental_plan=plan)

        response = api.delete(detail_url(plan))

        assert (
            response.json()["detail"]
            == "Este convênio tem 2 pacientes. Troque o convênio desses pacientes antes de excluir."
        )


class TestAuth:
    def test_list_without_header_is_rejected(self, client):
        assert client.get(LIST_URL).status_code == 401

    def test_create_without_header_is_rejected(self, client):
        response = client.post(LIST_URL, {"name": "Plano Teste"}, content_type="application/json")

        assert response.status_code == 401
        assert not DentalPlan.objects.exists()

    def test_delete_without_header_is_rejected(self, client):
        plan = DentalPlan.objects.create(name="Plano Teste")

        assert client.delete(detail_url(plan)).status_code == 401
        assert DentalPlan.objects.exists()

    def test_any_user_sees_the_shared_plans(self, client, as_other_user):
        plan = DentalPlan.objects.create(name="Plano Teste")

        response = client.get(LIST_URL, headers=as_other_user)

        assert response.status_code == 200
        assert response.json() == [{"id": plan.pk, "name": "Plano Teste"}]


def test_database_rejects_duplicate_names_ignoring_case():
    from django.db import IntegrityError

    DentalPlan.objects.create(name="Plano Teste")
    with pytest.raises(IntegrityError):
        DentalPlan.objects.create(name="PLANO TESTE")
