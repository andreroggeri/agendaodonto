"""Reminder rules API, and Reminders planned through every Appointment write path."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from django.utils import timezone

from appointments.models import Appointment
from patients.models import Patient
from reminders.messages import render_message
from reminders.models import Reminder, ReminderRule
from reminders.services import changes_for_rule, plan_for_appointment

pytestmark = pytest.mark.django_db

RULES_URL = "/api/reminder-rules/"
APPOINTMENTS_URL = "/api/appointments/"
SP = ZoneInfo("America/Sao_Paulo")


def in_days(days, hours=0):
    """A whole-minute time relative to now, so the tests keep working as time passes."""
    return (timezone.now() + timedelta(days=days, hours=hours)).replace(second=0, microsecond=0)


def make_patient():
    return Patient.objects.create(name="Paciente Teste", phone="+5511900000000", sex="F")


def make_rule(lead_minutes=24 * 60, message="Olá {nome}, sua consulta é em {data} às {hora}."):
    return ReminderRule.objects.create(lead_minutes=lead_minutes, message=message)


def make_appointment(start, status="pending"):
    return Appointment.objects.create(patient=make_patient(), start=start, status=status)


def create_appointment(api, start, **extra):
    response = api.post(APPOINTMENTS_URL, {"patient": make_patient().pk, "start": start.isoformat(), **extra})
    assert response.status_code == 201, response.json()
    return response


def reminder(appointment, rule):
    return Reminder.objects.get(appointment=appointment, rule=rule)


class TestRulesApi:
    def test_lists_rules_by_lead_time_longest_first(self, api):
        hour = make_rule(60, "Daqui a pouco, {nome}.")
        day = make_rule(24 * 60)

        response = api.get(RULES_URL)

        assert response.status_code == 200
        assert response.json() == [
            {"id": day.pk, "lead_minutes": 1440, "message": "Olá {nome}, sua consulta é em {data} às {hora}."},
            {"id": hour.pk, "lead_minutes": 60, "message": "Daqui a pouco, {nome}."},
        ]

    def test_creates_a_rule(self, api):
        response = api.post(RULES_URL, {"lead_minutes": 120, "message": "Até já, {nome}!"})

        assert response.status_code == 201
        assert ReminderRule.objects.get().lead_minutes == 120

    def test_updates_a_rule(self, api):
        rule = make_rule()

        response = api.patch(f"{RULES_URL}{rule.pk}/", {"message": "Lembrete: {data} às {hora}."})

        assert response.status_code == 200
        rule.refresh_from_db()
        assert rule.message == "Lembrete: {data} às {hora}."

    @pytest.mark.parametrize("lead_minutes", [0, 30 * 24 * 60 + 1])
    def test_lead_time_out_of_range_is_a_field_error(self, api, lead_minutes):
        response = api.post(RULES_URL, {"lead_minutes": lead_minutes, "message": "Oi {nome}"})

        assert response.status_code == 400
        assert "lead_minutes" in response.json()

    def test_unknown_placeholder_is_a_field_error(self, api):
        response = api.post(RULES_URL, {"lead_minutes": 60, "message": "Oi {paciente}, até {hora}"})

        assert response.status_code == 400
        assert response.json()["message"] == ["Use apenas {nome}, {data} e {hora}. Não reconhecido: {paciente}."]

    def test_empty_message_is_a_field_error(self, api):
        response = api.post(RULES_URL, {"lead_minutes": 60, "message": " "})

        assert response.status_code == 400
        assert "message" in response.json()

    def test_any_user_sees_the_shared_rules(self, client, as_other_user):
        rule = make_rule()

        response = client.get(RULES_URL, headers=as_other_user)

        assert response.status_code == 200
        assert [r["id"] for r in response.json()] == [rule.pk]


class TestNewRule:
    def test_plans_reminders_for_future_appointments_only(self, api):
        future = make_appointment(in_days(3))
        past = make_appointment(in_days(-3))

        response = api.post(RULES_URL, {"lead_minutes": 60, "message": "Oi {nome}"})

        rule = ReminderRule.objects.get(pk=response.json()["id"])
        assert reminder(future, rule).due_at == future.start - timedelta(hours=1)
        assert reminder(future, rule).status == "planned"
        assert not Reminder.objects.filter(appointment=past).exists()

    def test_skips_a_future_appointment_closer_than_the_lead_time(self, api):
        soon = make_appointment(in_days(0, hours=2))

        response = api.post(RULES_URL, {"lead_minutes": 24 * 60, "message": "Oi {nome}"})

        assert reminder(soon, response.json()["id"]).status == "skipped"

    def test_changing_the_lead_time_re_plans_unsent_reminders(self, api):
        rule = make_rule(24 * 60)
        appointment = make_appointment(in_days(3))
        plan_for_appointment(appointment)

        api.patch(f"{RULES_URL}{rule.pk}/", {"lead_minutes": 120})

        assert reminder(appointment, rule).due_at == appointment.start - timedelta(hours=2)


def test_changes_for_rule_previews_a_new_lead_time_without_writing():
    rule = make_rule(24 * 60)
    appointment = make_appointment(in_days(3))
    make_appointment(in_days(-3))
    plan_for_appointment(appointment)
    before = reminder(appointment, rule).due_at

    rule.lead_minutes = 120  # not saved
    [(changed, [change])] = changes_for_rule(rule)

    assert changed == appointment
    assert (change.due_at, change.status) == (appointment.start - timedelta(hours=2), "planned")
    assert reminder(appointment, rule).due_at == before


NO_CHANGES = {"planned": 0, "rescheduled": 0, "skipped": 0, "cancelled": 0}


def snapshot():
    return sorted(Reminder.objects.values_list("id", "rule_id", "due_at", "status"))


class TestPreview:
    def test_new_rule_counts_planned_and_skipped_without_writing(self, api):
        make_appointment(in_days(3))
        make_appointment(in_days(4))
        make_appointment(in_days(0, hours=2))  # closer than the lead time
        make_appointment(in_days(-3))  # past: untouched

        response = api.post(f"{RULES_URL}preview/", {"lead_minutes": 24 * 60, "message": "Oi {nome}"})

        assert response.status_code == 200
        assert response.json() == {**NO_CHANGES, "planned": 2, "skipped": 1}
        assert not ReminderRule.objects.exists()
        assert not Reminder.objects.exists()

    def test_lead_time_change_counts_each_bucket_without_writing(self, api):
        rule = make_rule(60)
        moved = [make_appointment(in_days(3)), make_appointment(in_days(4))]
        too_late = make_appointment(in_days(0, hours=5))  # planned an hour before; a day is too late
        was_skipped = make_appointment(in_days(0, hours=5))
        sent = make_appointment(in_days(2))
        for appointment in [*moved, too_late, was_skipped, sent]:
            plan_for_appointment(appointment)
        Reminder.objects.filter(appointment=was_skipped).update(status="skipped")
        Reminder.objects.filter(appointment=sent).update(status="sent")
        before = snapshot()

        response = api.post(f"{RULES_URL}{rule.pk}/preview/", {"lead_minutes": 24 * 60})

        assert response.status_code == 200
        assert response.json() == {**NO_CHANGES, "rescheduled": 2, "skipped": 1}
        assert snapshot() == before
        assert ReminderRule.objects.get().lead_minutes == 60

    def test_message_only_change_has_no_changes(self, api):
        rule = make_rule()
        plan_for_appointment(make_appointment(in_days(3)))

        response = api.post(f"{RULES_URL}{rule.pk}/preview/", {"message": "Novo texto, {nome}."})

        assert response.json() == NO_CHANGES
        assert ReminderRule.objects.get().message != "Novo texto, {nome}."

    def test_invalid_values_are_field_errors(self, api):
        rule = make_rule()

        response = api.post(f"{RULES_URL}{rule.pk}/preview/", {"lead_minutes": 0, "message": "Oi {paciente}"})

        assert response.status_code == 400
        assert set(response.json()) == {"lead_minutes", "message"}

    def test_apply_matches_the_preview(self, api):
        rule = make_rule(60)
        moved = make_appointment(in_days(3))
        too_late = make_appointment(in_days(0, hours=5))
        for appointment in [moved, too_late]:
            plan_for_appointment(appointment)

        preview = api.post(f"{RULES_URL}{rule.pk}/preview/", {"lead_minutes": 24 * 60}).json()
        api.patch(f"{RULES_URL}{rule.pk}/", {"lead_minutes": 24 * 60})

        assert preview == {**NO_CHANGES, "rescheduled": 1, "skipped": 1}
        assert reminder(moved, rule).due_at == moved.start - timedelta(days=1)
        assert reminder(too_late, rule).status == "skipped"


class TestDelete:
    def setup_rule_with_reminders(self):
        rule = make_rule()
        planned, skipped, sent = (make_appointment(in_days(d)) for d in (3, 4, 5))
        past = make_appointment(in_days(-3))
        for appointment in (planned, skipped, sent, past):
            plan_for_appointment(appointment)
        Reminder.objects.filter(appointment=skipped).update(status="skipped")
        Reminder.objects.filter(appointment__in=[sent, past]).update(status="sent")
        return rule, planned, skipped, sent, past

    def test_preview_counts_planned_reminders_without_writing(self, api):
        rule, *_ = self.setup_rule_with_reminders()
        before = snapshot()

        response = api.get(f"{RULES_URL}{rule.pk}/delete-preview/")

        assert response.json() == {**NO_CHANGES, "cancelled": 1}
        assert snapshot() == before

    def test_cancels_unsent_reminders_and_keeps_sent_ones(self, api):
        rule, planned, skipped, sent, past = self.setup_rule_with_reminders()

        response = api.delete(f"{RULES_URL}{rule.pk}/")

        assert response.status_code == 204
        assert [reminder(a, rule).status for a in (planned, skipped, sent, past)] == [
            "cancelled",
            "cancelled",
            "sent",
            "sent",
        ]
        assert ReminderRule.all_objects.get(pk=rule.pk).deleted_at is not None

    def test_deleted_rule_leaves_the_list_and_the_api(self, api):
        rule, *_ = self.setup_rule_with_reminders()
        kept = make_rule(60)

        api.delete(f"{RULES_URL}{rule.pk}/")

        assert [r["id"] for r in api.get(RULES_URL).json()] == [kept.pk]
        assert api.patch(f"{RULES_URL}{rule.pk}/", {"lead_minutes": 120}).status_code == 404
        assert api.get(f"{RULES_URL}{rule.pk}/delete-preview/").status_code == 404

    def test_deleted_rule_is_not_re_planned_on_appointment_save(self, api):
        rule = make_rule(24 * 60)
        appointment_id = create_appointment(api, in_days(3)).json()["id"]
        api.delete(f"{RULES_URL}{rule.pk}/")

        response = api.patch(f"{APPOINTMENTS_URL}{appointment_id}/", {"start": in_days(5).isoformat()})

        assert reminder(appointment_id, rule).status == "cancelled"
        assert [r["status"] for r in response.json()["reminders"]] == ["cancelled"]

    def test_deleted_rule_plans_nothing_for_new_appointments(self, api):
        rule = make_rule()
        api.delete(f"{RULES_URL}{rule.pk}/")

        response = create_appointment(api, in_days(3))

        assert response.json()["reminders"] == []

    def test_skipped_reminder_of_a_past_appointment_keeps_its_status(self, api):
        rule = make_rule()
        past_skipped, past_planned = make_appointment(in_days(-3)), make_appointment(in_days(-2))
        for appointment in (past_skipped, past_planned):
            plan_for_appointment(appointment)
        Reminder.objects.filter(appointment=past_skipped).update(status="skipped")
        Reminder.objects.filter(appointment=past_planned).update(status="planned")

        api.delete(f"{RULES_URL}{rule.pk}/")

        assert reminder(past_skipped, rule).status == "skipped"
        assert reminder(past_planned, rule).status == "cancelled"

    def test_admin_edits_a_reminder_of_a_deleted_rule(self, api, client, as_dentist):
        rule, _, _, sent, _ = self.setup_rule_with_reminders()
        api.delete(f"{RULES_URL}{rule.pk}/")
        sent_reminder = reminder(sent, rule)
        url = f"/admin/reminders/reminder/{sent_reminder.pk}/change/"
        due = timezone.localtime(sent_reminder.due_at)

        assert client.get(url, headers=as_dentist).status_code == 200
        response = client.post(
            url,
            {
                "appointment": sent.pk,
                "due_at_0": due.strftime("%d/%m/%Y"),
                "due_at_1": due.strftime("%H:%M:%S"),
                "status": "sent",
                "detail": "Nota",
            },
            headers=as_dentist,
        )

        assert response.status_code == 302, response.content
        assert reminder(sent, rule).detail == "Nota"

    def test_sent_reminder_still_shows_its_deleted_rule(self, api):
        rule, _, _, sent, _ = self.setup_rule_with_reminders()
        api.delete(f"{RULES_URL}{rule.pk}/")

        assert reminder(sent, rule).rule.lead_minutes == rule.lead_minutes


class TestAppointmentWrites:
    def test_create_plans_one_reminder_per_rule(self, api):
        day, hour = make_rule(24 * 60), make_rule(60)
        start = in_days(3)

        response = create_appointment(api, start)

        assert response.json()["reminders"] == [
            {
                "id": reminder(response.json()["id"], day).pk,
                "rule": day.pk,
                "lead_minutes": 1440,
                "due_at": (start - timedelta(days=1)).astimezone(SP).isoformat(),
                "status": "planned",
            },
            {
                "id": reminder(response.json()["id"], hour).pk,
                "rule": hour.pk,
                "lead_minutes": 60,
                "due_at": (start - timedelta(hours=1)).astimezone(SP).isoformat(),
                "status": "planned",
            },
        ]

    def test_create_closer_than_the_lead_time_is_skipped(self, api):
        make_rule(24 * 60)

        response = create_appointment(api, in_days(0, hours=3))

        assert [r["status"] for r in response.json()["reminders"]] == ["skipped"]

    def test_create_cancelled_gets_cancelled_reminders(self, api):
        make_rule()

        response = create_appointment(api, in_days(3), status="cancelled")

        assert [r["status"] for r in response.json()["reminders"]] == ["cancelled"]

    def test_patch_drag_re_plans(self, api):
        rule = make_rule(24 * 60)
        appointment = Appointment.objects.get(pk=create_appointment(api, in_days(3)).json()["id"])
        new_start = in_days(5)

        response = api.patch(f"{APPOINTMENTS_URL}{appointment.pk}/", {"start": new_start.isoformat()})

        assert response.json()["reminders"][0]["status"] == "planned"
        assert reminder(appointment, rule).due_at == new_start - timedelta(days=1)

    def test_patch_drag_to_within_the_lead_time_skips(self, api):
        rule = make_rule(24 * 60)
        appointment_id = create_appointment(api, in_days(3)).json()["id"]

        api.patch(f"{APPOINTMENTS_URL}{appointment_id}/", {"start": in_days(0, hours=5).isoformat()})

        assert reminder(appointment_id, rule).status == "skipped"

    def test_patch_cancel_then_confirm(self, api):
        rule = make_rule()
        appointment_id = create_appointment(api, in_days(3)).json()["id"]
        url = f"{APPOINTMENTS_URL}{appointment_id}/"

        response = api.patch(url, {"status": "cancelled"})
        assert reminder(appointment_id, rule).status == "cancelled"
        assert response.json()["reminders"][0]["status"] == "cancelled"

        api.patch(url, {"status": "confirmed"})
        assert reminder(appointment_id, rule).status == "planned"

    def test_patch_no_show_changes_nothing(self, api):
        rule = make_rule()
        appointment_id = create_appointment(api, in_days(3)).json()["id"]
        before = reminder(appointment_id, rule)
        assert before.status == "planned"

        api.patch(f"{APPOINTMENTS_URL}{appointment_id}/", {"status": "no_show", "start": in_days(4).isoformat()})

        after = reminder(appointment_id, rule)
        assert (after.due_at, after.status) == (before.due_at, "planned")

    def test_put_re_plans(self, api):
        rule = make_rule(60)
        appointment = Appointment.objects.get(pk=create_appointment(api, in_days(3)).json()["id"])
        new_start = in_days(6)

        api.put(
            f"{APPOINTMENTS_URL}{appointment.pk}/",
            {"patient": appointment.patient_id, "start": new_start.isoformat(), "duration": 30, "status": "pending"},
        )

        assert reminder(appointment, rule).due_at == new_start - timedelta(hours=1)

    def test_a_sent_reminder_is_not_re_planned_when_moved(self, api):
        rule = make_rule()
        appointment_id = create_appointment(api, in_days(3)).json()["id"]
        sent = reminder(appointment_id, rule)
        Reminder.objects.filter(pk=sent.pk).update(status="sent")

        api.patch(f"{APPOINTMENTS_URL}{appointment_id}/", {"start": in_days(5).isoformat()})

        assert reminder(appointment_id, rule).due_at == sent.due_at

    def test_list_shows_reminders(self, api):
        make_rule()
        create_appointment(api, in_days(3))

        [appointment] = api.get(APPOINTMENTS_URL).json()

        assert [r["status"] for r in appointment["reminders"]] == ["planned"]


def test_plan_for_appointment_takes_now():
    rule = make_rule(60)
    appointment = make_appointment(datetime(2030, 1, 10, 9, tzinfo=SP))

    plan_for_appointment(appointment, now=datetime(2030, 1, 10, 8, 30, tzinfo=SP))

    assert reminder(appointment, rule).status == "skipped"


class TestRenderMessage:
    def test_fills_the_placeholders_in_sao_paulo_time(self):
        start = datetime(2026, 11, 28, 17, 30, tzinfo=ZoneInfo("UTC"))  # 14:30 in São Paulo

        text = render_message("Olá {nome}, sua consulta é em {data} às {hora}.", "Paciente Teste", start)

        assert text == "Olá Paciente Teste, sua consulta é em 28/11/2026 às 14:30."

    def test_leaves_other_braces_alone(self):
        start = datetime(2026, 1, 5, 9, 5, tzinfo=SP)

        assert render_message("{nome} {x} {hora} {}", "Ana", start) == "Ana {x} 09:05 {}"

    def test_reminder_renders_its_rule_for_its_appointment(self):
        rule = make_rule(60, "Oi {nome}, {data} {hora}")
        appointment = make_appointment(datetime(2030, 3, 2, 8, 0, tzinfo=SP))
        plan_for_appointment(appointment)

        assert reminder(appointment, rule).message() == "Oi Paciente Teste, 02/03/2030 08:00"
