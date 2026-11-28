from django.db import transaction
from rest_framework import viewsets

from .models import ReminderRule
from .serializers import ReminderRuleSerializer
from .services import plan_for_rule


class ReminderRuleViewSet(viewsets.ModelViewSet):
    queryset = ReminderRule.objects.all()
    serializer_class = ReminderRuleSerializer
    pagination_class = None
    # No delete yet: it must cancel the rule's unsent Reminders, which comes with #223.
    http_method_names = ["get", "post", "put", "patch", "head", "options"]

    def perform_create(self, serializer):
        with transaction.atomic():
            plan_for_rule(serializer.save())

    def perform_update(self, serializer):
        with transaction.atomic():
            plan_for_rule(serializer.save())
