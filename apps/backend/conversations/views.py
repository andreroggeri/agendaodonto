from typing import Any, cast

from rest_framework import serializers
from rest_framework.request import Request
from rest_framework.response import Response

from core.views import InternalAPIView

from .ingest import MessageData, ingest_messages
from .models import ChatMessage


def _opt_str(max_length: int | None = None, *, source: str | None = None, trim: bool = True) -> serializers.CharField:
    return serializers.CharField(
        source=source,
        max_length=max_length,
        required=False,
        allow_blank=True,
        allow_null=True,
        default="",
        trim_whitespace=trim,
    )


class IngestMessageSerializer(serializers.Serializer):
    remoteJid = serializers.CharField(source="remote_jid", max_length=128)  # noqa: N815
    phone = _opt_str(32)
    externalId = serializers.CharField(source="external_id", max_length=128)  # noqa: N815
    fromMe = serializers.BooleanField(source="from_me")  # noqa: N815
    pushName = _opt_str(255, source="push_name")  # noqa: N815
    type = _opt_str(64)
    text = _opt_str(trim=False)
    timestamp = serializers.DateTimeField()
    source = serializers.ChoiceField(choices=ChatMessage.Source.choices)
    isReminder = serializers.BooleanField(source="is_reminder", required=False, default=False)  # noqa: N815


class IngestBatchSerializer(serializers.Serializer):
    messages = IngestMessageSerializer(many=True)


def _to_message(item: dict[str, Any]) -> MessageData:
    cleaned: dict[str, Any] = {**item, **{k: item.get(k) or "" for k in ("phone", "push_name", "type", "text")}}
    return MessageData(**cleaned)


class InternalMessageIngestView(InternalAPIView):
    """Service-token endpoint receiving 1:1 WhatsApp messages pushed from apps/messaging."""

    def post(self, request: Request) -> Response:
        serializer = IngestBatchSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        validated = cast(dict[str, list[dict[str, Any]]], serializer.validated_data)
        return Response(ingest_messages([_to_message(item) for item in validated["messages"]]))
