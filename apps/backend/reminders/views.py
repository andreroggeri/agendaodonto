from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response

from .models import ReminderRule
from .serializers import ReminderRulePreviewSerializer, ReminderRuleSerializer
from .services import delete_rule, plan_for_rule, preview_delete, preview_rule


class ReminderRuleViewSet(viewsets.ModelViewSet):
    """Reminder rules. Saving or deleting one re-plans its Reminders; the preview actions show
    what that would change, without writing, so the page can ask the Dentist to confirm."""

    queryset = ReminderRule.objects.all()  # deleted rules excluded
    serializer_class = ReminderRuleSerializer
    pagination_class = None

    def perform_create(self, serializer: ReminderRuleSerializer) -> None:
        with transaction.atomic():
            plan_for_rule(serializer.save())

    def perform_update(self, serializer: ReminderRuleSerializer) -> None:
        with transaction.atomic():
            plan_for_rule(serializer.save())

    def perform_destroy(self, instance: ReminderRule) -> None:
        delete_rule(instance)

    @extend_schema(
        operation_id="api_reminder_rules_preview_new",
        request=ReminderRuleSerializer,
        responses=ReminderRulePreviewSerializer,
    )
    @action(detail=False, methods=["post"], url_path="preview")
    def preview_create(self, request: Request) -> Response:
        """What creating this rule would change. Writes nothing."""
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        return Response(preview_rule(ReminderRule(**serializer.validated_data)))

    @extend_schema(
        operation_id="api_reminder_rules_preview_change",
        request=ReminderRuleSerializer,
        responses=ReminderRulePreviewSerializer,
    )
    @action(detail=True, methods=["post"], url_path="preview")
    def preview_update(self, request: Request, pk: str | None = None) -> Response:
        """What saving these values on the rule would change. Writes nothing."""
        rule = self.get_object()
        serializer = self.get_serializer(rule, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        for field, value in serializer.validated_data.items():
            setattr(rule, field, value)  # not saved
        return Response(preview_rule(rule))

    @extend_schema(
        operation_id="api_reminder_rules_preview_delete", request=None, responses=ReminderRulePreviewSerializer
    )
    @action(detail=True, methods=["get"], url_path="delete-preview")
    def preview_destroy(self, request: Request, pk: str | None = None) -> Response:
        """What deleting the rule would change. Writes nothing."""
        return Response(preview_delete(self.get_object()))
