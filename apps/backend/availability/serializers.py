import itertools
from datetime import date, time
from typing import Any

from django.db import DatabaseError, transaction
from rest_framework import serializers
from rest_framework.exceptions import NotFound

from .models import END_TIME_ERROR, TimeOff, Weekday, WorkingHours


class WorkingHoursSerializer(serializers.ModelSerializer):
    class Meta:
        model = WorkingHours
        fields = ["weekday", "start_time", "end_time"]

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        if attrs["start_time"] >= attrs["end_time"]:
            raise serializers.ValidationError({"end_time": END_TIME_ERROR})
        return attrs


class WorkingWeekSerializer(serializers.Serializer):
    """The whole week of working hours. Saving replaces every range; a weekday with none is closed."""

    ranges = WorkingHoursSerializer(many=True)

    def validate_ranges(self, ranges: list[dict[str, Any]]) -> list[dict[str, Any]]:
        ordered = sorted(ranges, key=lambda r: (r["weekday"], r["start_time"]))
        for previous, current in itertools.pairwise(ordered):
            if previous["weekday"] == current["weekday"] and current["start_time"] < previous["end_time"]:
                day = Weekday(current["weekday"]).label
                raise serializers.ValidationError(f"Os horários de {day} se sobrepõem.")
        return ordered


class TimeOffSerializer(serializers.ModelSerializer):
    """Start time applies to the start date and end time to the end date; no time means the whole day."""

    class Meta:
        model = TimeOff
        fields = ["id", "start_date", "end_date", "start_time", "end_time", "label"]

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        def current(field: str) -> Any:
            return attrs[field] if field in attrs else getattr(self.instance, field, None)

        start_date: date = current("start_date")
        end_date: date = current("end_date")
        if end_date < start_date:
            raise serializers.ValidationError({"end_date": "A data de fim não pode ser antes do início."})
        start_time: time | None = current("start_time")
        end_time: time | None = current("end_time")
        if start_date == end_date and start_time and end_time and end_time <= start_time:
            raise serializers.ValidationError({"end_time": END_TIME_ERROR})
        return attrs

    def update(self, instance: TimeOff, validated_data: dict[str, Any]) -> TimeOff:
        # A plain save() would re-insert a row deleted since it was loaded; force an UPDATE instead.
        for field, value in validated_data.items():
            setattr(instance, field, value)
        try:
            with transaction.atomic():  # Savepoint, so a caller's transaction survives the miss.
                instance.save(force_update=True)
        except DatabaseError as error:
            if "did not affect any rows" not in str(error):
                raise
            raise NotFound from error
        return instance
