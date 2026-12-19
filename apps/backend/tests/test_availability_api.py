from datetime import time

import pytest
from django.contrib import admin
from django.core.exceptions import ValidationError
from django.db import DatabaseError, connection, transaction
from django.test.utils import CaptureQueriesContext
from rest_framework.exceptions import NotFound

from availability.models import TimeOff, WorkingHours
from availability.serializers import TimeOffSerializer

pytestmark = pytest.mark.django_db

WORKING_HOURS_URL = "/api/settings/working-hours/"
TIME_OFF_URL = "/api/settings/time-off/"


def r(weekday, start, end):
    return {"weekday": weekday, "start_time": start, "end_time": end}


def test_endpoints_require_auth(client):
    assert client.get(WORKING_HOURS_URL).status_code == 401
    assert client.get(TIME_OFF_URL).status_code == 401


class TestWorkingHours:
    def test_empty_week_is_all_closed(self, api):
        response = api.get(WORKING_HOURS_URL)

        assert response.status_code == 200
        assert response.json() == {"ranges": []}

    def test_put_replaces_the_week_with_a_lunch_gap(self, api):
        WorkingHours.objects.create(weekday=5, start_time="08:00", end_time="12:00")

        response = api.put(
            WORKING_HOURS_URL,
            {"ranges": [r(0, "14:00", "18:00"), r(0, "08:00", "12:00"), r(2, "09:00", "17:00")]},
        )

        assert response.status_code == 200
        expected = [r(0, "08:00:00", "12:00:00"), r(0, "14:00:00", "18:00:00"), r(2, "09:00:00", "17:00:00")]
        assert response.json() == {"ranges": expected}
        assert api.get(WORKING_HOURS_URL).json() == {"ranges": expected}
        assert not WorkingHours.objects.filter(weekday=5).exists()  # Saturday is now closed

    def test_put_empty_list_closes_every_day(self, api):
        WorkingHours.objects.create(weekday=0, start_time="08:00", end_time="12:00")

        response = api.put(WORKING_HOURS_URL, {"ranges": []})

        assert response.status_code == 200
        assert WorkingHours.objects.count() == 0

    def test_overlapping_ranges_on_a_day_are_rejected(self, api):
        WorkingHours.objects.create(weekday=0, start_time="08:00", end_time="12:00")

        response = api.put(WORKING_HOURS_URL, {"ranges": [r(1, "08:00", "12:00"), r(1, "11:00", "15:00")]})

        assert response.status_code == 400
        assert response.json() == {"ranges": ["Os horários de Terça se sobrepõem."]}
        assert list(WorkingHours.objects.values_list("weekday", flat=True)) == [0]  # unchanged

    def test_touching_ranges_are_allowed(self, api):
        response = api.put(WORKING_HOURS_URL, {"ranges": [r(1, "08:00", "12:00"), r(1, "12:00", "15:00")]})

        assert response.status_code == 200

    def test_same_times_on_different_days_are_allowed(self, api):
        response = api.put(WORKING_HOURS_URL, {"ranges": [r(1, "08:00", "12:00"), r(2, "08:00", "12:00")]})

        assert response.status_code == 200

    @pytest.mark.parametrize(("start", "end"), [("12:00", "08:00"), ("08:00", "08:00")])
    def test_end_must_be_after_start(self, api, start, end):
        response = api.put(WORKING_HOURS_URL, {"ranges": [r(0, start, end)]})

        assert response.status_code == 400
        assert response.json() == {"ranges": {"0": {"end_time": ["O horário de fim deve ser depois do início."]}}}

    def test_put_holds_an_advisory_lock_while_replacing(self, api):
        with CaptureQueriesContext(connection) as queries:
            response = api.put(WORKING_HOURS_URL, {"ranges": [r(0, "08:00", "12:00")]})

        assert response.status_code == 200
        sql = [q["sql"] for q in queries.captured_queries]
        lock = next(i for i, q in enumerate(sql) if "pg_advisory_xact_lock" in q)
        assert lock < next(i for i, q in enumerate(sql) if q.startswith("DELETE"))

    def test_admin_save_takes_the_week_lock_before_the_overlap_check(self, client, as_dentist):
        data = {"weekday": 1, "start_time": "08:00", "end_time": "12:00"}
        with CaptureQueriesContext(connection) as queries:
            response = client.post("/admin/availability/workinghours/add/", data, headers=as_dentist)

        assert response.status_code == 302, response.content
        sql = [q["sql"] for q in queries.captured_queries]
        lock = next(i for i, q in enumerate(sql) if "pg_advisory_xact_lock" in q)
        assert lock < next(i for i, q in enumerate(sql) if '"availability_workinghours"' in q and "SELECT" in q)
        assert WorkingHours.objects.count() == 1

    def test_model_clean_rejects_overlap_on_the_same_day(self):
        WorkingHours.objects.create(weekday=1, start_time="08:00", end_time="12:00")

        with pytest.raises(ValidationError, match="Os horários de Terça se sobrepõem."):
            WorkingHours(weekday=1, start_time="11:00", end_time="15:00").full_clean()
        WorkingHours(weekday=1, start_time="12:00", end_time="15:00").full_clean()  # touching
        WorkingHours(weekday=2, start_time="08:00", end_time="12:00").full_clean()  # other day

    def test_model_clean_ignores_the_row_itself(self):
        hours = WorkingHours.objects.create(weekday=1, start_time="08:00", end_time="12:00")
        hours.end_time = time(13)

        hours.full_clean()

    def test_invalid_weekday_is_rejected(self, api):
        response = api.put(WORKING_HOURS_URL, {"ranges": [r(7, "08:00", "12:00")]})

        assert response.status_code == 400


class TestTimeOff:
    def test_create_list_update_delete(self, api):
        created = api.post(TIME_OFF_URL, {"start_date": "2027-01-10", "end_date": "2027-01-20", "label": "Férias"})
        assert created.status_code == 201
        body = created.json()
        assert body["start_time"] is None
        assert body["end_time"] is None
        detail = f"{TIME_OFF_URL}{body['id']}/"

        assert [t["label"] for t in api.get(TIME_OFF_URL).json()] == ["Férias"]

        updated = api.patch(detail, {"start_date": "2027-01-15", "start_time": "13:00", "end_time": "18:00"})
        assert updated.status_code == 200
        assert updated.json()["start_time"] == "13:00:00"

        assert api.delete(detail).status_code == 204
        assert TimeOff.objects.count() == 0

    def test_partial_day_time_off(self, api):
        response = api.post(
            TIME_OFF_URL,
            {"start_date": "2027-02-01", "end_date": "2027-02-01", "start_time": "14:00", "end_time": "16:00"},
        )

        assert response.status_code == 201
        assert response.json()["label"] == ""

    def test_end_date_before_start_is_rejected(self, api):
        response = api.post(TIME_OFF_URL, {"start_date": "2027-01-10", "end_date": "2027-01-09"})

        assert response.status_code == 400
        assert response.json() == {"end_date": ["A data de fim não pode ser antes do início."]}

    def test_patch_cannot_move_end_date_before_start(self, api):
        time_off = TimeOff.objects.create(start_date="2027-01-10", end_date="2027-01-12")

        response = api.patch(f"{TIME_OFF_URL}{time_off.pk}/", {"end_date": "2027-01-01"})

        assert response.status_code == 400

    def test_same_day_end_time_must_be_after_start(self, api):
        response = api.post(
            TIME_OFF_URL,
            {"start_date": "2027-01-10", "end_date": "2027-01-10", "start_time": "15:00", "end_time": "09:00"},
        )

        assert response.status_code == 400
        assert response.json() == {"end_time": ["O horário de fim deve ser depois do início."]}

    def test_listed_in_date_order(self, api):
        TimeOff.objects.create(start_date="2027-03-01", end_date="2027-03-01", label="Congresso")
        TimeOff.objects.create(start_date="2027-01-01", end_date="2027-01-01", label="Ano novo")

        assert [t["label"] for t in api.get(TIME_OFF_URL).json()] == ["Ano novo", "Congresso"]

    def test_model_clean_rejects_same_day_end_time_not_after_start(self):
        with pytest.raises(ValidationError) as error:
            TimeOff(start_date="2027-01-10", end_date="2027-01-10", start_time="15:00", end_time="15:00").full_clean()

        assert error.value.message_dict == {"end_time": ["O horário de fim deve ser depois do início."]}
        TimeOff(start_date="2027-01-10", end_date="2027-01-11", start_time="15:00", end_time="09:00").full_clean()
        TimeOff(start_date="2027-01-10", end_date="2027-01-10", start_time="15:00").full_clean()

    def test_update_of_a_deleted_row_is_not_found_and_not_recreated(self):
        time_off = TimeOff.objects.create(start_date="2027-01-10", end_date="2027-01-12")
        serializer = TimeOffSerializer(time_off, data={"label": "Férias"}, partial=True)
        assert serializer.is_valid()
        TimeOff.objects.filter(pk=time_off.pk).delete()

        with pytest.raises(NotFound):
            serializer.save()

        assert TimeOff.objects.count() == 0

    def test_patch_locks_the_row_before_loading_it(self, api):
        time_off = TimeOff.objects.create(start_date="2027-01-10", end_date="2027-01-12")
        with CaptureQueriesContext(connection) as queries:
            response = api.patch(f"{TIME_OFF_URL}{time_off.pk}/", {"label": "Férias"})

        assert response.status_code == 200
        loads = [q["sql"] for q in queries.captured_queries if '"availability_timeoff"' in q["sql"]]
        assert loads[0].startswith("SELECT")
        assert loads[0].endswith("FOR UPDATE")

    def test_admin_save_of_a_deleted_row_does_not_recreate_it(self, rf):
        time_off = TimeOff.objects.create(start_date="2027-01-10", end_date="2027-01-12")
        TimeOff.objects.filter(pk=time_off.pk).delete()
        time_off.label = "Férias"

        with pytest.raises(DatabaseError), transaction.atomic():  # The admin view's own transaction.
            admin.site.get_model_admin(TimeOff).save_model(rf.post("/"), time_off, None, change=True)

        assert TimeOff.objects.count() == 0
