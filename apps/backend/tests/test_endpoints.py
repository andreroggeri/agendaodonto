import pytest

from .conftest import WEBAPP_ORIGIN

pytestmark = pytest.mark.django_db


def test_health_needs_no_auth(client):
    response = client.get("/health/")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_schema_is_served(client, as_dentist):
    response = client.get("/api/schema/", headers=as_dentist)

    assert response.status_code == 200
    assert b"openapi: 3" in response.content


def test_cors_allows_credentials_from_webapp_origin(client):
    response = client.options(
        "/api/me/",
        headers={"Origin": WEBAPP_ORIGIN, "Access-Control-Request-Method": "GET"},
    )

    assert response["Access-Control-Allow-Origin"] == WEBAPP_ORIGIN
    assert response["Access-Control-Allow-Credentials"] == "true"


def test_cors_ignores_other_origins(client):
    response = client.options(
        "/api/me/",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"},
    )

    assert "Access-Control-Allow-Origin" not in response
