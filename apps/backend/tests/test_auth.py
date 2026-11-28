import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.test import Client

from .conftest import DENTIST_EMAIL

pytestmark = pytest.mark.django_db

ME_URL = "/api/me/"
INTERNAL_PING_URL = "/internal/ping/"


class TestRemoteEmailHeader:
    def test_dentist_email_is_authenticated(self, client, as_dentist):
        response = client.get(ME_URL, headers=as_dentist)

        assert response.status_code == 200
        assert response.json() == {"email": DENTIST_EMAIL}

    def test_dentist_email_match_ignores_case_and_spaces(self, client):
        response = client.get(ME_URL, headers={"Remote-Email": "  Dentist@Example.COM "})

        assert response.status_code == 200

    def test_first_request_creates_the_dentist_as_superuser(self, client, as_dentist):
        client.get(ME_URL, headers=as_dentist)

        dentist = get_user_model().objects.get(email=DENTIST_EMAIL)
        assert dentist.is_staff
        assert dentist.is_superuser
        assert not dentist.has_usable_password()

    def test_other_email_is_rejected(self, client):
        response = client.get(ME_URL, headers={"Remote-Email": "someone@example.com"})

        assert response.status_code == 403
        assert not get_user_model().objects.exists()

    def test_missing_header_is_rejected(self, client):
        response = client.get(ME_URL)

        assert response.status_code == 401

    def test_empty_header_is_rejected(self, client):
        response = client.get(ME_URL, headers={"Remote-Email": ""})

        assert response.status_code == 401


class TestServiceToken:
    def test_token_works_on_internal_endpoint(self, client, with_service_token):
        response = client.get(INTERNAL_PING_URL, headers=with_service_token)

        assert response.status_code == 200
        assert response.json() == {"status": "ok"}

    def test_wrong_token_is_rejected_on_internal_endpoint(self, client):
        response = client.get(INTERNAL_PING_URL, headers={"Authorization": "Bearer wrong"})

        assert response.status_code == 401

    def test_missing_token_is_rejected_on_internal_endpoint(self, client):
        response = client.get(INTERNAL_PING_URL)

        assert response.status_code == 401

    def test_token_does_not_work_on_normal_endpoint(self, client, with_service_token):
        response = client.get(ME_URL, headers=with_service_token)

        assert response.status_code == 401

    def test_dentist_header_does_not_work_on_internal_endpoint(self, client, as_dentist):
        response = client.get(INTERNAL_PING_URL, headers=as_dentist)

        assert response.status_code == 401


class TestAdmin:
    def test_admin_is_reachable_with_dentist_header(self, client, as_dentist):
        response = client.get("/admin/", headers=as_dentist)

        assert response.status_code == 200

    def test_admin_redirects_to_login_without_header(self, client):
        response = client.get("/admin/")

        assert response.status_code == 302

    def test_admin_rejects_other_email(self, client):
        response = client.get("/admin/", headers={"Remote-Email": "someone@example.com"})

        assert response.status_code == 302

    def test_admin_session_ends_when_header_disappears(self, client, as_dentist):
        client.get("/admin/", headers=as_dentist)

        response = client.get("/admin/")

        assert response.status_code == 302

    def test_admin_session_ends_when_header_switches_to_another_email(self, client, as_dentist):
        client.get("/admin/", headers=as_dentist)

        response = client.get("/admin/", headers={"Remote-Email": "someone@example.com"})

        assert response.status_code == 302
        assert "/admin/login/" in response["Location"]


class TestAdminWithCsrf:
    ADD_GROUP_URL = "/admin/auth/group/add/"

    @pytest.fixture
    def csrf_client(self):
        return Client(enforce_csrf_checks=True)

    def test_admin_post_with_csrf_token_works(self, csrf_client, as_dentist):
        csrf_client.get(self.ADD_GROUP_URL, headers=as_dentist)
        token = csrf_client.cookies["csrftoken"].value

        response = csrf_client.post(
            self.ADD_GROUP_URL,
            {"name": "Front desk", "csrfmiddlewaretoken": token},
            headers=as_dentist,
        )

        assert response.status_code == 302
        assert Group.objects.filter(name="Front desk").exists()

    def test_admin_post_without_csrf_token_is_rejected(self, csrf_client, as_dentist):
        csrf_client.get(self.ADD_GROUP_URL, headers=as_dentist)

        response = csrf_client.post(self.ADD_GROUP_URL, {"name": "Front desk"}, headers=as_dentist)

        assert response.status_code == 403
        assert not Group.objects.exists()
