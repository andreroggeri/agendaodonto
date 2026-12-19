import pytest

from availability.models import TimeOff, WorkingHours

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
