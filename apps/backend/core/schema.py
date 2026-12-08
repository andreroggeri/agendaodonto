"""Tell drf-spectacular how our auth classes look in the OpenAPI schema."""

from drf_spectacular.extensions import OpenApiAuthenticationExtension
from drf_spectacular.openapi import AutoSchema
from drf_spectacular.plumbing import build_bearer_security_scheme_object


class RemoteEmailScheme(OpenApiAuthenticationExtension):
    target_class = "core.auth.RemoteEmailAuthentication"
    name = "remoteEmail"

    def get_security_definition(self, auto_schema: AutoSchema) -> dict[str, str]:
        return {"type": "apiKey", "in": "header", "name": "Remote-Email"}


class ServiceTokenScheme(OpenApiAuthenticationExtension):
    target_class = "core.auth.ServiceTokenAuthentication"
    name = "serviceToken"

    def get_security_definition(self, auto_schema: AutoSchema) -> dict[str, str]:
        return build_bearer_security_scheme_object(header_name="Authorization", token_prefix="Bearer")  # noqa: S106
