import pytest
from django.core.cache import cache

DENTIST_EMAIL = "dentist@example.com"
OTHER_EMAIL = "andre@example.com"
SERVICE_TOKEN = "test-service-token"
WEBAPP_ORIGIN = "http://localhost:5173"


@pytest.fixture(autouse=True)
def _empty_cache():
    yield
    cache.clear()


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


@pytest.fixture
def api(client, as_dentist):
    """JSON requests as the Dentist."""

    class Api:
        def get(self, url):
            return client.get(url, headers=as_dentist)

        def post(self, url, data):
            return client.post(url, data, content_type="application/json", headers=as_dentist)

        def put(self, url, data):
            return client.put(url, data, content_type="application/json", headers=as_dentist)

        def patch(self, url, data):
            return client.patch(url, data, content_type="application/json", headers=as_dentist)

        def delete(self, url):
            return client.delete(url, headers=as_dentist)

    return Api()
