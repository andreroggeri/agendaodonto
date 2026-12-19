import pytest
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.db import connection
from django.test import Client
from django.test.utils import CaptureQueriesContext

from .conftest import DENTIST_EMAIL, OTHER_EMAIL

pytestmark = pytest.mark.django_db

ME_URL = "/api/me/"
INTERNAL_PING_URL = "/internal/ping/"


class TestRemoteEmailHeader:
    def test_email_is_authenticated(self, client, as_dentist):
        response = client.get(ME_URL, headers=as_dentist)

        assert response.status_code == 200
        assert response.json() == {"email": DENTIST_EMAIL, "name": "", "ai_scheduling_enabled": False}

    def test_email_is_lowercased_and_trimmed(self, client):
        response = client.get(ME_URL, headers={"Remote-Email": "  Dentist@Example.COM "})

        assert response.status_code == 200
        assert get_user_model().objects.get().username == DENTIST_EMAIL

    def test_first_request_creates_the_user_as_superuser(self, client, as_dentist):
        client.get(ME_URL, headers=as_dentist)

        user = get_user_model().objects.get(username=DENTIST_EMAIL)
        assert user.email == DENTIST_EMAIL
        assert user.is_staff
        assert user.is_superuser
        assert not user.has_usable_password()

    def test_second_email_is_accepted_and_gets_its_own_user(self, client, as_dentist, as_other_user):
        client.get(ME_URL, headers=as_dentist)

        response = client.get(ME_URL, headers=as_other_user)

        assert response.status_code == 200
        assert response.json() == {"email": OTHER_EMAIL, "name": "", "ai_scheduling_enabled": False}
        users = get_user_model().objects.order_by("username")
        assert [u.username for u in users] == [OTHER_EMAIL, DENTIST_EMAIL]
        assert all(u.is_staff and u.is_superuser for u in users)

    def test_repeat_requests_reuse_the_user(self, client, as_dentist):
        client.get(ME_URL, headers=as_dentist)
        client.get(ME_URL, headers=as_dentist)

        assert get_user_model().objects.count() == 1

    @pytest.mark.parametrize("value", ["not-an-email", "a@b@c.com", "x" * 140 + "@example.com"])
    def test_invalid_email_is_rejected(self, client, value):
        response = client.get(ME_URL, headers={"Remote-Email": value})

        assert response.status_code == 403
        assert not get_user_model().objects.exists()

    def test_deactivated_user_is_rejected(self, client, as_dentist):
        client.get(ME_URL, headers=as_dentist)
        get_user_model().objects.filter(username=DENTIST_EMAIL).update(is_active=False)

        response = client.get(ME_URL, headers=as_dentist)

        assert response.status_code == 403

    def test_missing_header_is_rejected(self, client):
        response = client.get(ME_URL)

        assert response.status_code == 401

    def test_empty_header_is_rejected(self, client):
        response = client.get(ME_URL, headers={"Remote-Email": ""})

        assert response.status_code == 401


class TestRemoteNameHeader:
    # tinyauth sends printable ASCII only (see SanitizeHeader), so this is what really arrives.
    NAME = "Andre Roggeri Campos"

    def name_header(self, name):
        return {"Remote-Email": DENTIST_EMAIL, "Remote-Name": name}

    def stored_name(self):
        user = get_user_model().objects.get(username=DENTIST_EMAIL)
        return (user.first_name, user.last_name)

    def test_name_is_saved_and_returned(self, client):
        response = client.get(ME_URL, headers=self.name_header(self.NAME))

        assert response.json() == {"email": DENTIST_EMAIL, "name": self.NAME, "ai_scheduling_enabled": False}
        assert self.stored_name() == ("Andre", "Roggeri Campos")

    def test_accent_stripped_by_tinyauth_is_saved_as_sent(self, client):
        # tinyauth drops the "é" from "André" before it reaches us.
        response = client.get(ME_URL, headers=self.name_header("Andr Roggeri Campos"))

        assert response.json()["name"] == "Andr Roggeri Campos"
        assert self.stored_name() == ("Andr", "Roggeri Campos")

    def test_utf8_bytes_on_the_wire_are_decoded(self, client):
        # If a proxy ever sends UTF-8, WSGI decodes the bytes as latin-1, so "é" arrives as "Ã©".
        on_the_wire = "André Roggeri Campos".encode().decode("latin-1")

        response = client.get(ME_URL, headers=self.name_header(on_the_wire))

        assert response.json()["name"] == "André Roggeri Campos"

    def test_name_is_updated_when_it_changes(self, client):
        client.get(ME_URL, headers=self.name_header("Andre Campos"))

        response = client.get(ME_URL, headers=self.name_header(self.NAME))

        assert response.json()["name"] == self.NAME
        assert self.stored_name() == ("Andre", "Roggeri Campos")

    def test_same_name_is_not_written_again(self, client):
        client.get(ME_URL, headers=self.name_header(self.NAME))

        with CaptureQueriesContext(connection) as queries:
            client.get(ME_URL, headers=self.name_header(self.NAME))

        assert not [q for q in queries if q["sql"].startswith("UPDATE")]

    @pytest.mark.parametrize("headers", [{}, {"Remote-Name": ""}, {"Remote-Name": "   "}])
    def test_missing_or_empty_name_keeps_the_stored_one(self, client, headers):
        client.get(ME_URL, headers=self.name_header(self.NAME))

        response = client.get(ME_URL, headers={"Remote-Email": DENTIST_EMAIL, **headers})

        assert response.status_code == 200
        assert response.json()["name"] == self.NAME

    def test_single_word_name(self, client):
        response = client.get(ME_URL, headers=self.name_header("  Luana  "))

        assert response.json()["name"] == "Luana"
        assert self.stored_name() == ("Luana", "")

    def test_long_name_is_trimmed_to_fit(self, client):
        response = client.get(ME_URL, headers=self.name_header("A" * 200 + " " + "B" * 200))

        assert response.status_code == 200
        assert self.stored_name() == ("A" * 150, "B" * 150)

    def test_admin_saves_the_name(self, client):
        client.get("/admin/", headers=self.name_header("Andre"))
        client.get("/admin/", headers=self.name_header(self.NAME))  # already logged in

        assert self.stored_name() == ("Andre", "Roggeri Campos")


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

    def test_header_does_not_work_on_internal_endpoint(self, client, as_dentist):
        response = client.get(INTERNAL_PING_URL, headers=as_dentist)

        assert response.status_code == 401


class TestAdmin:
    def test_admin_is_reachable_with_header(self, client, as_dentist):
        response = client.get("/admin/", headers=as_dentist)

        assert response.status_code == 200

    def test_admin_is_reachable_for_any_user(self, client, as_other_user):
        response = client.get("/admin/", headers=as_other_user)

        assert response.status_code == 200

    def test_admin_redirects_to_login_without_header(self, client):
        response = client.get("/admin/")

        assert response.status_code == 302

    def test_admin_rejects_invalid_email(self, client):
        response = client.get("/admin/", headers={"Remote-Email": "not-an-email"})

        assert response.status_code == 302
        assert not get_user_model().objects.exists()

    def test_admin_session_ends_when_header_disappears(self, client, as_dentist):
        client.get("/admin/", headers=as_dentist)

        response = client.get("/admin/")

        assert response.status_code == 302

    def test_switching_header_logs_in_the_new_user(self, client, as_dentist, as_other_user):
        client.get("/admin/", headers=as_dentist)

        response = client.get("/admin/", headers=as_other_user)

        # RemoteUserMiddleware logs the old user out, then logs the new one in.
        assert response.status_code == 200
        assert response.wsgi_request.user.username == OTHER_EMAIL
        new_user = get_user_model().objects.get(username=OTHER_EMAIL)
        assert client.session["_auth_user_id"] == str(new_user.pk)

    def test_all_users_see_the_same_data(self, client, as_dentist, as_other_user):
        # One practice: no per-user scoping. What one user saves, the other sees.
        Group.objects.create(name="Saved by the Dentist")

        response = client.get("/admin/auth/group/", headers=as_other_user)

        assert response.status_code == 200
        assert b"Saved by the Dentist" in response.content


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
