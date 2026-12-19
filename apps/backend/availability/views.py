from typing import Any, cast

from django.db import transaction
from drf_spectacular.utils import extend_schema
from rest_framework import viewsets
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import TimeOff, WorkingHours
from .serializers import TimeOffSerializer, WorkingWeekSerializer


class WorkingHoursView(APIView):
    """The clinic's working hours for the whole week, read and replaced in one call."""

    @extend_schema(responses=WorkingWeekSerializer)
    def get(self, request: Request) -> Response:
        return Response(WorkingWeekSerializer({"ranges": WorkingHours.objects.all()}).data)

    @extend_schema(request=WorkingWeekSerializer, responses=WorkingWeekSerializer)
    def put(self, request: Request) -> Response:
        serializer = WorkingWeekSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        ranges = cast(dict[str, Any], serializer.validated_data)["ranges"]
        with transaction.atomic():
            WorkingHours.objects.all().delete()
            WorkingHours.objects.bulk_create(WorkingHours(**r) for r in ranges)
        return Response(WorkingWeekSerializer({"ranges": WorkingHours.objects.all()}).data)


class TimeOffViewSet(viewsets.ModelViewSet):
    queryset = TimeOff.objects.all()
    serializer_class = TimeOffSerializer
