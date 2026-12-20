import pytest
import requests
import responses

pytestmark = pytest.mark.django_db

MESSAGING = "http://messaging.test"
STATUS_URL = "/api/whatsapp/status/"
QR_URL = "/api/whatsapp/qr/"
LOGOUT_URL = "/api/whatsapp/logout/"
HEALTH_URL = "/health/whatsapp/"


@pytest.fixture
def mocked():
    with responses.RequestsMock() as rsps:
        yield rsps


@pytest.mark.parametrize(("method", "url"), [("get", STATUS_URL), ("get", QR_URL), ("post", LOGOUT_URL)])
def test_needs_the_dentist(client, with_service_token, method, url):
    # No messaging mock: an unauthenticated request must not reach messaging.
    assert getattr(client, method)(url).status_code == 401
    assert getattr(client, method)(url, headers=with_service_token).status_code == 401


class TestStatus:
    def test_connected(self, api, mocked):
        mocked.get(f"{MESSAGING}/session/status", json={"state": "connected", "phone": "+5511999999999"})

        response = api.get(STATUS_URL)

        assert response.status_code == 200
        assert response.json() == {"state": "connected", "phone": "+5511999999999"}
        assert mocked.calls[0].request.headers["Authorization"] == "Bearer test-messaging-token"

    def test_waiting_for_qr(self, api, mocked):
        mocked.get(f"{MESSAGING}/session/status", json={"state": "qr", "phone": None})

        assert api.get(STATUS_URL).json() == {"state": "qr", "phone": None}


class TestQr:
    def test_qr(self, api, mocked):
        mocked.get(f"{MESSAGING}/session/qr", json={"qr": "2@abc,def"})

        response = api.get(QR_URL)

        assert response.status_code == 200
        assert response.json() == {"qr": "2@abc,def"}

    def test_no_qr(self, api, mocked):
        mocked.get(f"{MESSAGING}/session/qr", json={"qr": None})

        assert api.get(QR_URL).json() == {"qr": None}


class TestLogout:
    def test_logout(self, api, mocked):
        mocked.post(f"{MESSAGING}/session/logout", json={"ok": True})

        response = api.post(LOGOUT_URL, {})

        assert response.status_code == 204
        assert len(mocked.calls) == 1

    def test_get_is_not_allowed(self, api):
        assert api.get(LOGOUT_URL).status_code == 405


@pytest.mark.parametrize(
    ("method", "url", "messaging_path"),
    [
        ("GET", STATUS_URL, "/session/status"),
        ("GET", QR_URL, "/session/qr"),
        ("POST", LOGOUT_URL, "/session/logout"),
    ],
)
class TestMessagingDown:
    @staticmethod
    def call(api, method, url):
        return api.get(url) if method == "GET" else api.post(url, {})

    @pytest.mark.parametrize("failure", [{"status": 503}, {"body": requests.ConnectionError("refused")}])
    def test_unavailable(self, api, mocked, method, url, messaging_path, failure):
        mocked.add(method, f"{MESSAGING}{messaging_path}", **failure)

        response = self.call(api, method, url)

        assert response.status_code == 503
        assert response.json()["code"] == "messaging_unavailable"
        assert response.json()["detail"]

    def test_unexpected_error(self, api, mocked, method, url, messaging_path):
        mocked.add(method, f"{MESSAGING}{messaging_path}", status=401, json={"error": "unauthorized"})

        response = self.call(api, method, url)

        assert response.status_code == 502
        assert response.json()["code"] == "messaging_error"


class TestHealth:
    """No auth: Uptime Kuma polls it to alert when the WhatsApp session drops."""

    def test_connected(self, client, mocked):
        mocked.get(f"{MESSAGING}/session/status", json={"state": "connected", "phone": "+5511999999999"})

        response = client.get(HEALTH_URL)

        assert response.status_code == 200
        assert response.json() == {"status": "connected"}

    @pytest.mark.parametrize("state", ["qr", "connecting"])
    def test_not_paired(self, client, mocked, state):
        mocked.get(f"{MESSAGING}/session/status", json={"state": state, "phone": None})

        response = client.get(HEALTH_URL)

        assert response.status_code == 503
        assert response.json() == {"status": state}

    @pytest.mark.parametrize("failure", [{"status": 503}, {"body": requests.ConnectionError("refused")}])
    def test_messaging_down(self, client, mocked, failure):
        mocked.get(f"{MESSAGING}/session/status", **failure)

        response = client.get(HEALTH_URL)

        assert response.status_code == 503
        assert response.json() == {"status": "messaging unavailable"}

    def test_messaging_error(self, client, mocked):
        mocked.get(f"{MESSAGING}/session/status", status=401, json={"error": "unauthorized"})

        response = client.get(HEALTH_URL)

        assert response.status_code == 503
        assert response.json() == {"status": "messaging error"}
