from django.conf import settings
from django.db import DatabaseError, connection
from django.http import HttpRequest, JsonResponse
from drf_spectacular.utils import extend_schema
from rest_framework import serializers
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from .auth import ServiceTokenAuthentication


def health(request: HttpRequest) -> JsonResponse:
    """No auth. Used by Kubernetes probes and Uptime Kuma."""
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except DatabaseError:
        return JsonResponse({"status": "database unavailable"}, status=503)
    return JsonResponse({"status": "ok"})


class MeSerializer(serializers.Serializer):
    email = serializers.EmailField()
    name = serializers.CharField(allow_blank=True, help_text="Display name from tinyauth. Empty if unknown.")
    ai_scheduling_enabled = serializers.BooleanField(help_text="Drafts may carry a scheduling action (#472).")


class MeView(APIView):
    """The signed-in user."""

    @extend_schema(responses=MeSerializer)
    def get(self, request: Request) -> Response:
        user = request.user
        me = {
            "email": user.email,
            "name": user.get_full_name(),
            "ai_scheduling_enabled": settings.AI_SCHEDULING_ENABLED,
        }
        return Response(MeSerializer(me).data)


@extend_schema(exclude=True)  # the schema is for the webapp; it can't call these
class InternalAPIView(APIView):
    """Base for /internal/ endpoints: service token only, never the Remote-Email header."""

    authentication_classes = [ServiceTokenAuthentication]
    permission_classes = [IsAuthenticated]


class StatusSerializer(serializers.Serializer):
    status = serializers.CharField()


class InternalPingView(InternalAPIView):
    @extend_schema(responses=StatusSerializer)
    def get(self, request: Request) -> Response:
        return Response({"status": "ok"})
