import pytest
import yaml
from django.core.management import call_command

pytestmark = pytest.mark.django_db


@pytest.fixture
def schema(client, as_dentist):
    response = client.get("/api/schema/", headers=as_dentist)
    assert response.status_code == 200
    return yaml.safe_load(response.content)


def test_schema_leaves_out_internal_endpoints(schema):
    assert not [path for path in schema["paths"] if path.startswith("/internal/")]


def test_schema_leaves_out_itself(schema):
    assert "/api/schema/" not in schema["paths"]


def test_schema_describes_the_remote_email_header(schema):
    assert schema["components"]["securitySchemes"]["remoteEmail"] == {
        "type": "apiKey",
        "in": "header",
        "name": "Remote-Email",
    }
    assert schema["paths"]["/api/me/"]["get"]["security"] == [{"remoteEmail": []}]


def test_schema_generates_without_warnings(tmp_path):
    call_command("spectacular", "--validate", "--fail-on-warn", "--file", str(tmp_path / "schema.yml"))
