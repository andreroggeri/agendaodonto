"""WhatsApp page endpoints: pass the session status, QR and logout through from messaging.

When messaging fails, every endpoint answers with a `MessagingErrorSerializer` body:
- 503 `messaging_unavailable`: messaging is down or timed out. Try again later.
- 502 `messaging_error`: messaging answered something unexpected (e.g. a bad token).
"""

import logging

from django.http import HttpRequest, JsonResponse
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import serializers, status
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from . import messaging

logger = logging.getLogger(__name__)

UNAVAILABLE = "O serviço do WhatsApp está fora do ar. Tente novamente em alguns minutos."
FAILED = "O serviço do WhatsApp respondeu com um erro. Tente novamente mais tarde."

# Named in settings.ENUM_NAME_OVERRIDES, so the schema gets clear enum names.
SESSION_STATES = ["connecting", "qr", "connected"]
ERROR_CODES = ["messaging_unavailable", "messaging_error"]


class WhatsAppStatusSerializer(serializers.Serializer):
    state = serializers.ChoiceField(
        choices=SESSION_STATES,
        help_text="connecting: starting up; qr: waiting for the QR to be scanned; connected: paired.",
    )
    phone = serializers.CharField(allow_null=True, help_text="Paired phone number, only when connected.")


class WhatsAppQrSerializer(serializers.Serializer):
    qr = serializers.CharField(allow_null=True, help_text="QR code text to render, or null when there is none.")


class MessagingErrorSerializer(serializers.Serializer):
    code = serializers.ChoiceField(choices=ERROR_CODES)
    detail = serializers.CharField(help_text="Message to show the Dentist.")


ERROR_RESPONSES = {
    502: OpenApiResponse(MessagingErrorSerializer, description="Messaging answered with an unexpected error."),
    503: OpenApiResponse(MessagingErrorSerializer, description="Messaging is unreachable. Try again later."),
}


class WhatsAppView(APIView):
    """Turns messaging failures into a 503/502 body the webapp can show."""

    def handle_exception(self, exc: Exception) -> Response:
        if isinstance(exc, messaging.MessagingUnavailable):
            logger.warning("messaging unavailable: %s", exc)
            return Response(
                {"code": "messaging_unavailable", "detail": UNAVAILABLE}, status=status.HTTP_503_SERVICE_UNAVAILABLE
            )
        if isinstance(exc, messaging.MessagingError):
            logger.error("messaging error: %s", exc)
            return Response({"code": "messaging_error", "detail": FAILED}, status=status.HTTP_502_BAD_GATEWAY)
        return super().handle_exception(exc)


class WhatsAppStatusView(WhatsAppView):
    @extend_schema(operation_id="api_whatsapp_status", responses={200: WhatsAppStatusSerializer, **ERROR_RESPONSES})
    def get(self, request: Request) -> Response:
        """WhatsApp session state."""
        return Response(WhatsAppStatusSerializer(messaging.session_status()).data)


class WhatsAppQrView(WhatsAppView):
    @extend_schema(operation_id="api_whatsapp_qr", responses={200: WhatsAppQrSerializer, **ERROR_RESPONSES})
    def get(self, request: Request) -> Response:
        """Current pairing QR code. It changes every few seconds while pairing, so poll it."""
        return Response({"qr": messaging.session_qr()})


class WhatsAppLogoutView(WhatsAppView):
    @extend_schema(operation_id="api_whatsapp_logout", request=None, responses={204: None, **ERROR_RESPONSES})
    def post(self, request: Request) -> Response:
        """Unpair WhatsApp. Messaging then starts a new pairing."""
        messaging.session_logout()
        return Response(status=status.HTTP_204_NO_CONTENT)


def health(request: HttpRequest) -> JsonResponse:
    """No auth. Uptime Kuma polls it: 200 only while WhatsApp is paired."""
    try:
        state = messaging.session_status()["state"]
    except messaging.MessagingUnavailable as exc:
        logger.warning("messaging unavailable: %s", exc)
        return JsonResponse({"status": "messaging unavailable"}, status=503)
    except messaging.MessagingError as exc:
        logger.error("messaging error: %s", exc)
        return JsonResponse({"status": "messaging error"}, status=503)
    return JsonResponse({"status": state}, status=200 if state == "connected" else 503)
