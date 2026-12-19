import logging
from datetime import datetime
from functools import partial
from typing import Any, cast

from django.conf import settings
from django.db import transaction
from django.db.models import F, QuerySet
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, extend_schema
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from core import messaging, whatsapp
from core.views import InternalAPIView

from . import serializers as s
from .filters import ConversationFilter
from .ingest import MessageData, ingest_messages
from .models import (
    ACTIVE_SUGGESTION_STATUSES,
    AUDIO_MESSAGE_TYPE,
    ChatMessage,
    ClinicSettings,
    Conversation,
    SuggestedReply,
)
from .queries import enrich_conversations, with_needs_reply
from .scheduling_execute import ActionError, execute_action
from .services import ReplyError, ReplyNoWhatsAppError, send_reply
from .style_lint import normalized_edit_distance
from .tasks import enqueue_transcription, request_suggested_reply

logger = logging.getLogger(__name__)

EMPTY_REPLY_DETAIL = "A mensagem não pode estar vazia."
INVALID_ACTION_DETAIL = "Ação de agendamento inválida."
CONFIRM_ACTION_DETAIL = "Confirme ou remova a ação de agendamento."
SCHEDULING_OFF_DETAIL = "O agendamento pela IA está desligado. Envie só o texto ou agende na Agenda."
TIMEOUT_DETAIL = "O envio demorou demais e pode já ter sido entregue. Verifique antes de tentar novamente."
REPLY_ERROR_RESPONSES = {
    400: OpenApiResponse(
        s.ReplyErrorSerializer, description="Invalid reply, conversation without phone, or the action failed."
    ),
    409: OpenApiResponse(s.ReplyErrorSerializer, description="The suggestion is no longer available."),
    422: OpenApiResponse(s.ReplyErrorSerializer, description="Phone number is not registered on WhatsApp."),
    502: OpenApiResponse(s.ReplyErrorSerializer, description="Messaging answered with an unexpected error."),
    503: OpenApiResponse(s.ReplyErrorSerializer, description="Messaging is unreachable. Try again later."),
    504: OpenApiResponse(s.ReplyErrorSerializer, description="Send timed out; message may have been delivered."),
}
SUGGESTION_ID = OpenApiParameter("suggestion_id", int, OpenApiParameter.PATH)


def _stale_suggestion_response() -> Response:
    return Response(
        {"code": "stale_suggestion", "detail": "Esta sugestão não está mais disponível."},
        status=status.HTTP_409_CONFLICT,
    )


def _lock_conversation(conversation: Conversation) -> Conversation:
    return get_object_or_404(Conversation.objects.select_for_update(), pk=conversation.pk)


def _claim_suggestion(conversation: Conversation, suggestion_id: int, data: dict[str, Any]) -> SuggestedReply | None:
    """Record the outcome and run the action, committed before sending so no rollback can make the suggestion
    READY again. An `ActionError` rolls the claim back: nothing is booked and nothing is sent."""
    text = data.get("text")
    with transaction.atomic():
        conversation = _lock_conversation(conversation)
        suggestion = get_object_or_404(SuggestedReply, pk=suggestion_id, conversation=conversation)
        if conversation.muted or suggestion.status != SuggestedReply.Status.READY:
            return None
        draft = suggestion.draft_text.strip()
        body = draft if text is None else text.strip()
        unchanged = body == draft
        suggestion.status = SuggestedReply.Status.SENT_AS_IS if unchanged else SuggestedReply.Status.EDITED
        suggestion.final_text = body
        suggestion.edit_distance = 0.0 if unchanged else normalized_edit_distance(draft, body)
        suggestion.save(update_fields=["status", "final_text", "edit_distance", "updated_at"])
        # Ran or removed by a send that then failed: the retry may leave it out (the card no longer shows it).
        not_yet_run = suggestion.action_outcome in ("", SuggestedReply.ActionOutcome.BLOCKED)
        if settings.AI_SCHEDULING_ENABLED and "action" in data:
            # Already run by a send that failed: execute_action returns that Appointment, it doesn't book twice.
            execute_action(suggestion, data["action"])
        elif settings.AI_SCHEDULING_ENABLED and suggestion.action_proposed is not None and not_yet_run:
            raise ActionError(CONFIRM_ACTION_DETAIL)  # a client unaware of the action would send it unseen
        suggestion.conversation = conversation
    return suggestion


def _release_suggestion(suggestion: SuggestedReply, last_message_at: datetime | None) -> None:
    """Nothing was sent: make the suggestion READY again unless the conversation moved on meanwhile."""
    with transaction.atomic():
        conversation = _lock_conversation(suggestion.conversation)
        moved_on = (
            conversation.muted
            or conversation.last_message_at != last_message_at
            or conversation.suggested_replies.filter(pk__gt=suggestion.pk).exists()
        )
        SuggestedReply.objects.filter(pk=suggestion.pk, status=suggestion.status).update(
            status=SuggestedReply.Status.SUPERSEDED if moved_on else SuggestedReply.Status.READY,
            final_text="",
            edit_distance=None,
            updated_at=timezone.now(),
        )


def _refuse_action_if_scheduling_off(data: dict[str, Any]) -> None:
    """A browser opened before the flag went off still sends the action: refuse it so the Dentist never thinks
    the booking happened when only the text went out."""
    if not settings.AI_SCHEDULING_ENABLED and data.get("action") is not None:
        raise ActionError(SCHEDULING_OFF_DETAIL)


def _send_suggestion(conversation: Conversation, suggestion_id: int, data: dict[str, Any]) -> Response:
    if (suggestion := _claim_suggestion(conversation, suggestion_id, data)) is None:
        return _stale_suggestion_response()
    last_message_at = suggestion.conversation.last_message_at
    try:
        message = send_reply(suggestion.conversation, suggestion.final_text)
    except (ReplyError, messaging.MessagingError) as exc:
        # One that may have been delivered keeps the suggestion closed, so a retry cannot send it twice.
        if not isinstance(exc, messaging.MessagingMaybeSent | messaging.MessagingSendTimedOut):
            _release_suggestion(suggestion, last_message_at)
        response = _reply_error_response(exc)
        if suggestion.action_appointment is None:
            return response
        # The action ran: the card must say so even if the Draft was superseded meanwhile.
        appointment = s.ConversationAppointmentSerializer(suggestion.action_appointment).data
        return Response(
            {**cast(dict[str, Any], response.data), "appointment": appointment}, status=response.status_code
        )
    return Response(s.ChatMessageSerializer(message).data, status=status.HTTP_201_CREATED)


def _reply_error_response(exc: ReplyError | ActionError | messaging.MessagingError) -> Response:
    if isinstance(exc, ActionError):
        return Response({"code": "action_failed", "detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    if isinstance(exc, ReplyNoWhatsAppError):
        return Response({"code": "no_whatsapp", "detail": str(exc)}, status=status.HTTP_422_UNPROCESSABLE_ENTITY)
    if isinstance(exc, ReplyError):
        return Response({"code": "invalid_reply", "detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    if isinstance(exc, messaging.MessagingMaybeSent | messaging.MessagingSendTimedOut):
        # Each reply gets a new reference, so a retry after a possible send could deliver it twice.
        logger.warning("reply messaging timeout: %s", exc)
        return Response({"code": "messaging_timeout", "detail": TIMEOUT_DETAIL}, status=504)
    if isinstance(exc, messaging.MessagingUnavailable):
        logger.warning("reply messaging unavailable: %s", exc)
        return Response({"code": "messaging_unavailable", "detail": whatsapp.UNAVAILABLE}, status=503)
    logger.error("reply messaging error: %s", exc)
    return Response({"code": "messaging_error", "detail": whatsapp.FAILED}, status=502)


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


class ConversationViewSet(viewsets.GenericViewSet):
    """Dentist-authenticated inbox endpoints for 1:1 WhatsApp conversations."""

    queryset = with_needs_reply(Conversation.objects.all()).order_by(
        "-needs_reply", F("last_message_at").desc(nulls_last=True), "-id"
    )
    serializer_class = s.ConversationSerializer
    filterset_class = ConversationFilter
    pagination_class = None
    http_method_names = ["get", "post", "patch", "head", "options"]

    def filter_queryset(self, queryset: QuerySet[Conversation]) -> QuerySet[Conversation]:
        return super().filter_queryset(queryset) if self.action == "list" else queryset

    def list(self, request: Request) -> Response:
        conversations = list(self.filter_queryset(self.get_queryset()))
        return Response(s.ConversationSerializer(enrich_conversations(conversations), many=True).data)

    def retrieve(self, request: Request, pk: str | None = None) -> Response:
        return Response(s.ConversationSerializer(enrich_conversations([self.get_object()])[0]).data)

    @extend_schema(request=s.ConversationUpdateSerializer, responses=s.ConversationSerializer)
    def partial_update(self, request: Request, pk: str | None = None) -> Response:
        conversation = self.get_object()
        body = s.ConversationUpdateSerializer(data=request.data, partial=True)
        body.is_valid(raise_exception=True)
        validated = cast(dict[str, bool], body.validated_data)
        if "muted" in validated:
            with transaction.atomic():
                conversation = _lock_conversation(conversation)
                conversation.muted = validated["muted"]
                if conversation.muted:
                    conversation.awaiting_reply = False
                    conversation.suggested_replies.filter(status__in=ACTIVE_SUGGESTION_STATUSES).update(
                        status=SuggestedReply.Status.SUPERSEDED, updated_at=timezone.now()
                    )
                conversation.save(update_fields=["muted", "awaiting_reply", "updated_at"])
        return Response(s.ConversationSerializer(enrich_conversations([conversation])[0]).data)

    @extend_schema(operation_id="api_conversations_summary", responses=s.ConversationSummarySerializer)
    @action(detail=False, methods=["get"], url_path="summary")
    def summary(self, request: Request) -> Response:
        count = with_needs_reply(Conversation.objects.all()).filter(needs_reply=True).count()
        return Response({"awaiting_reply_count": count})

    @extend_schema(operation_id="api_conversations_messages_list", responses=s.ChatMessageSerializer(many=True))
    @action(detail=True, methods=["get"], url_path="messages", filter_backends=[])
    def messages(self, request: Request, pk: str | None = None) -> Response:
        items = (
            self.get_object()
            .messages.select_related("card_read__patient__dental_plan", "card_read__dental_plan")
            .prefetch_related("card_read__candidates__dental_plan")
            .order_by("timestamp", "id")
        )
        return Response(s.ChatMessageSerializer(items, many=True).data)

    @extend_schema(
        operation_id="api_conversations_messages_create",
        request=s.SendMessageSerializer,
        responses={201: s.ChatMessageSerializer, **REPLY_ERROR_RESPONSES},
    )
    @messages.mapping.post
    def send_message(self, request: Request, pk: str | None = None) -> Response:
        conversation = self.get_object()
        body = s.SendMessageSerializer(data=request.data)
        if not body.is_valid() and "text" in body.errors:
            return _reply_error_response(ReplyError(EMPTY_REPLY_DETAIL))
        if "action" in body.errors:
            return _reply_error_response(ActionError(INVALID_ACTION_DETAIL))
        body.is_valid(raise_exception=True)
        data = cast(dict[str, Any], body.validated_data)
        try:
            if data.get("action") is not None and "suggestion_id" not in data:
                raise ActionError(INVALID_ACTION_DETAIL)  # only a Draft carries an action: never drop it silently
            _refuse_action_if_scheduling_off(data)
            if "suggestion_id" in data:
                return _send_suggestion(conversation, data["suggestion_id"], data)
            message = send_reply(conversation, data["text"])
        except (ReplyError, ActionError, messaging.MessagingError) as exc:
            return _reply_error_response(exc)
        return Response(s.ChatMessageSerializer(message).data, status=status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="api_conversations_suggestions_generate",
        request=s.GenerateSuggestionSerializer,
        responses={201: s.SuggestedReplySerializer},
    )
    @action(detail=True, methods=["post"], url_path="suggestions/generate", filter_backends=[])
    def generate_suggestion(self, request: Request, pk: str | None = None) -> Response:
        body = s.GenerateSuggestionSerializer(data=request.data)
        body.is_valid(raise_exception=True)
        hint = cast(dict[str, str], body.validated_data)["hint"]
        suggestion = request_suggested_reply(self.get_object(), steering_hint=hint)
        suggestion.refresh_from_db()
        return Response(s.SuggestedReplySerializer(suggestion).data, status=status.HTTP_201_CREATED)

    @extend_schema(
        operation_id="api_conversations_suggestions_send",
        parameters=[SUGGESTION_ID],
        request=s.SendSuggestionSerializer,
        responses={201: s.ChatMessageSerializer, **REPLY_ERROR_RESPONSES},
    )
    @action(detail=True, methods=["post"], url_path=r"suggestions/(?P<suggestion_id>\d+)/send", filter_backends=[])
    def send_suggestion(self, request: Request, pk: str | None = None, suggestion_id: str = "") -> Response:
        body = s.SendSuggestionSerializer(data=request.data)
        if not body.is_valid() and "action" in body.errors:
            return _reply_error_response(ActionError(INVALID_ACTION_DETAIL))
        body.is_valid(raise_exception=True)
        data = cast(dict[str, Any], body.validated_data)
        try:
            _refuse_action_if_scheduling_off(data)
            return _send_suggestion(self.get_object(), int(suggestion_id), data)
        except (ReplyError, ActionError, messaging.MessagingError) as exc:
            return _reply_error_response(exc)

    @extend_schema(
        operation_id="api_conversations_suggestions_dismiss",
        parameters=[SUGGESTION_ID],
        request=None,
        responses={204: None, 409: REPLY_ERROR_RESPONSES[409]},
    )
    @action(detail=True, methods=["post"], url_path=r"suggestions/(?P<suggestion_id>\d+)/dismiss", filter_backends=[])
    @transaction.atomic
    def dismiss_suggestion(self, request: Request, pk: str | None = None, suggestion_id: str | None = None) -> Response:
        conversation = _lock_conversation(self.get_object())
        suggestion = get_object_or_404(SuggestedReply, pk=suggestion_id, conversation=conversation)
        if suggestion.status not in ACTIVE_SUGGESTION_STATUSES:
            return _stale_suggestion_response()
        suggestion.status = SuggestedReply.Status.DISMISSED
        suggestion.save(update_fields=["status", "updated_at"])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @extend_schema(
        operation_id="api_conversations_messages_transcribe",
        request=None,
        responses={
            202: s.ChatMessageSerializer,
            400: OpenApiResponse(description="Message is not a live audio message."),
            404: OpenApiResponse(description="Conversation or message not found."),
        },
    )
    @action(detail=True, methods=["post"], url_path=r"messages/(?P<message_id>\d+)/transcribe", filter_backends=[])
    def transcribe_message(self, request: Request, pk: str | None = None, message_id: str | None = None) -> Response:
        conversation = self.get_object()
        message = get_object_or_404(ChatMessage, pk=message_id, conversation=conversation)
        if (
            message.source != ChatMessage.Source.LIVE
            or message.from_me
            or message.type != AUDIO_MESSAGE_TYPE
            or conversation.muted
            or message.transcript
        ):
            return Response({"detail": "Esta mensagem não pode ser transcrita."}, status=status.HTTP_400_BAD_REQUEST)
        pending = ChatMessage.TranscriptStatus.PENDING
        with transaction.atomic():
            # Claim atomically: a message already pending keeps its single queued task.
            claimed = ChatMessage.objects.filter(pk=message.pk).exclude(transcript_status=pending)
            if claimed.update(transcript_status=pending):
                transaction.on_commit(partial(enqueue_transcription, message.id))
        message.refresh_from_db(fields=["transcript_status"])
        return Response(s.ChatMessageSerializer(message).data, status=status.HTTP_202_ACCEPTED)


class ClinicSettingsView(APIView):
    """Singleton clinic FAQ and reply style profile for the Dentist."""

    @extend_schema(responses=s.ClinicSettingsSerializer)
    def get(self, request: Request) -> Response:
        return Response(s.ClinicSettingsSerializer(ClinicSettings.load()).data)

    @extend_schema(request=s.ClinicSettingsSerializer, responses=s.ClinicSettingsSerializer)
    def patch(self, request: Request) -> Response:
        ClinicSettings.load()
        # save() writes every column: lock the row so a concurrent PATCH cannot revert this one's fields.
        with transaction.atomic():
            settings_obj = ClinicSettings.objects.select_for_update().get(pk=1)
            previous_style = settings_obj.style_profile
            serializer = s.ClinicSettingsSerializer(settings_obj, data=request.data, partial=True)
            serializer.is_valid(raise_exception=True)
            validated = cast(dict[str, Any], serializer.validated_data)
            if "style_profile" in validated and validated["style_profile"] != previous_style:
                serializer.save(style_profile_edited_by_user=True)
            else:
                serializer.save()
        return Response(serializer.data)
