from typing import Any, cast

from django.db import connection, transaction
from django.db.models import QuerySet
from drf_spectacular.utils import extend_schema
from rest_framework import viewsets
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import TimeOff, WorkingHours
from .serializers import TimeOffSerializer, WorkingWeekSerializer

WORKING_HOURS_LOCK_KEY = 470_001  # Arbitrary, unique per lock in this app.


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
            # Serialize concurrent PUTs so two replacements can't both delete, then both insert.
            with connection.cursor() as cursor:
                cursor.execute("SELECT pg_advisory_xact_lock(%s)", [WORKING_HOURS_LOCK_KEY])
            WorkingHours.objects.all().delete()
            saved = WorkingHours.objects.bulk_create(WorkingHours(**r) for r in ranges)
        return Response(WorkingWeekSerializer({"ranges": saved}).data)


class TimeOffViewSet(viewsets.ModelViewSet):
    queryset = TimeOff.objects.all()
    serializer_class = TimeOffSerializer

    def get_queryset(self) -> QuerySet[TimeOff]:
        queryset = super().get_queryset()
        # Lock the row on update so two overlapping PATCHes can't each save a stale copy over the other.
        return queryset.select_for_update() if self.action in ("update", "partial_update") else queryset

    def update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        with transaction.atomic():  # Holds the row lock from load to save.
            return super().update(request, *args, **kwargs)
