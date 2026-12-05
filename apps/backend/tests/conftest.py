import pytest

DENTIST_EMAIL = "dentist@example.com"
OTHER_EMAIL = "andre@example.com"
SERVICE_TOKEN = "test-service-token"
WEBAPP_ORIGIN = "http://localhost:5173"


@pytest.fixture(autouse=True)
def _plain_static_storage(settings):
    # Manifest storage needs collectstatic; tests render admin pages without it.
    settings.STORAGES = {
        **settings.STORAGES,
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    }


@pytest.fixture
def as_dentist():
    return {"Remote-Email": DENTIST_EMAIL}


@pytest.fixture
def as_other_user():
    return {"Remote-Email": OTHER_EMAIL}


@pytest.fixture
def with_service_token():
    return {"Authorization": f"Bearer {SERVICE_TOKEN}"}
