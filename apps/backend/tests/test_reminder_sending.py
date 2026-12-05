"""The Reminder sweep: what gets sent, results, retries, and never sending twice."""

import json
import threading
import time
from datetime import timedelta

import pytest
import responses
from django.db import connection, transaction
from django.utils import timezone

from appointments.models import Appointment
from config.celery import app
from patients.models import Patient
from reminders.models import Reminder, ReminderRule
from reminders.tasks import QUEUED_STALE, send_due_reminders, send_reminder

pytestmark = pytest.mark.django_db

MESSAGES_URL = "http://messaging.test/messages"
PHONE = "+5511900000000"
SENT = {"status": 200, "json": {"status": "sent", "messageId": "ABC"}}
DOWN = {"status": 503, "json": {"status": "failed", "reason": "not_connected"}}


@pytest.fixture(autouse=True)
def eager_celery():
    # Retries run right away, in-process.
    app.conf.task_always_eager = True
    yield
    app.conf.task_always_eager = False


@pytest.fixture
def mocked():
    with responses.RequestsMock() as rsps:
        yield rsps


def make_reminder(due_in=timedelta(minutes=-1), start_in=timedelta(hours=1), status="planned", **extra):
    now = timezone.now()
    patient = Patient.objects.create(name="Maria Silva", phone=PHONE, sex="F")
    start = (now + start_in).replace(microsecond=0)
    appointment = Appointment.objects.create(patient=patient, start=start)
    rule = ReminderRule.objects.create(lead_minutes=60, message="Olá {nome}, consulta {data} às {hora}.")
    # Created directly: planning would skip a Reminder already past due.
    return Reminder.objects.create(appointment=appointment, rule=rule, due_at=now + due_in, status=status, **extra)


def sweep(capture):
    with capture(execute=True):
        return send_due_reminders()


class TestSweep:
    def test_sends_a_due_reminder_with_its_message(self, mocked, django_capture_on_commit_callbacks):
        reminder = make_reminder()
        mocked.post(MESSAGES_URL, **SENT)

        assert sweep(django_capture_on_commit_callbacks) == 1

        body = json.loads(mocked.calls[0].request.body)
        assert body == {"phone": PHONE, "message": reminder.message(), "reference": f"reminder-{reminder.pk}"}
        assert body["message"].startswith("Olá Maria Silva, consulta ")
        reminder.refresh_from_db()
        assert (reminder.status, reminder.detail) == ("sent", "")
        assert reminder.sent_at is not None

    @pytest.mark.parametrize("status", ["sent", "no_whatsapp", "failed", "skipped", "cancelled"])
    def test_leaves_reminders_that_are_not_planned(self, mocked, django_capture_on_commit_callbacks, status):
        make_reminder(status=status)

        assert sweep(django_capture_on_commit_callbacks) == 0

    def test_leaves_reminders_not_yet_due(self, mocked, django_capture_on_commit_callbacks):
        reminder = make_reminder(due_in=timedelta(minutes=5))

        assert sweep(django_capture_on_commit_callbacks) == 0
        reminder.refresh_from_db()
        assert reminder.status == "planned"

    def test_records_no_whatsapp(self, mocked, django_capture_on_commit_callbacks):
        reminder = make_reminder()
        mocked.post(MESSAGES_URL, status=422, json={"status": "no_whatsapp"})

        sweep(django_capture_on_commit_callbacks)

        reminder.refresh_from_db()
        assert (reminder.status, reminder.sent_at) == ("no_whatsapp", None)


class TestLateReminders:
    def test_sent_late_while_the_appointment_is_ahead(self, mocked, django_capture_on_commit_callbacks):
        reminder = make_reminder(due_in=timedelta(hours=-3), start_in=timedelta(minutes=10))
        mocked.post(MESSAGES_URL, **SENT)

        sweep(django_capture_on_commit_callbacks)

        reminder.refresh_from_db()
        assert reminder.status == "sent"

    def test_skipped_once_the_appointment_began(self, mocked, django_capture_on_commit_callbacks):
        reminder = make_reminder(due_in=timedelta(hours=-3), start_in=timedelta(minutes=-1))

        sweep(django_capture_on_commit_callbacks)

        assert len(mocked.calls) == 0
        reminder.refresh_from_db()
        assert reminder.status == "skipped"


class TestFailures:
    def test_retries_while_messaging_is_unavailable(self, mocked):
        reminder = make_reminder()
        mocked.post(MESSAGES_URL, **DOWN)
        mocked.post(MESSAGES_URL, **DOWN)
        mocked.post(MESSAGES_URL, **SENT)

        send_reminder.apply(args=(reminder.pk,))

        assert len(mocked.calls) == 3
        reminder.refresh_from_db()
        assert reminder.status == "sent"

    def test_failed_after_the_last_retry(self, mocked):
        reminder = make_reminder()
        mocked.post(MESSAGES_URL, **DOWN)

        send_reminder.apply(args=(reminder.pk,))

        assert len(mocked.calls) == send_reminder.max_retries + 1
        assert {call.request.body for call in mocked.calls} == {mocked.calls[0].request.body}
        reminder.refresh_from_db()
        assert reminder.status == "failed"
        assert "503" in reminder.detail

    def test_rejected_send_fails_without_retrying(self, mocked):
        reminder = make_reminder()
        mocked.post(MESSAGES_URL, status=400, json={"error": "invalid_phone"})

        send_reminder.apply(args=(reminder.pk,))

        assert len(mocked.calls) == 1
        reminder.refresh_from_db()
        assert reminder.status == "failed"
        assert "400" in reminder.detail


class TestNeverTwice:
    def test_overlapping_sweeps_queue_a_reminder_once(self, mocked, django_capture_on_commit_callbacks):
        reminder = make_reminder()
        mocked.post(MESSAGES_URL, **SENT)

        # The first sweep's task is still waiting in the queue when the next sweep runs.
        with django_capture_on_commit_callbacks() as queued:
            assert send_due_reminders() == 1
        assert sweep(django_capture_on_commit_callbacks) == 0
        for callback in queued:
            callback()

        assert len(mocked.calls) == 1
        reminder.refresh_from_db()
        assert reminder.status == "sent"

    def test_same_reminder_processed_twice_sends_once(self, mocked):
        reminder = make_reminder()
        mocked.post(MESSAGES_URL, **SENT)

        send_reminder.apply(args=(reminder.pk,))
        send_reminder.apply(args=(reminder.pk,))

        assert len(mocked.calls) == 1

    def test_requeues_a_reminder_whose_task_was_lost(self, mocked, django_capture_on_commit_callbacks):
        reminder = make_reminder(queued_at=timezone.now() - QUEUED_STALE - timedelta(minutes=1))
        mocked.post(MESSAGES_URL, **SENT)

        assert sweep(django_capture_on_commit_callbacks) == 1
        reminder.refresh_from_db()
        assert reminder.status == "sent"

    def test_reminder_moved_later_after_queueing_is_not_sent(self, mocked, django_capture_on_commit_callbacks):
        reminder = make_reminder()
        with django_capture_on_commit_callbacks() as queued:
            send_due_reminders()
        Reminder.objects.filter(pk=reminder.pk).update(due_at=timezone.now() + timedelta(hours=1))
        for callback in queued:
            callback()

        assert len(mocked.calls) == 0
        reminder.refresh_from_db()
        assert (reminder.status, reminder.queued_at) == ("planned", None)


@pytest.mark.django_db(transaction=True)
def test_waits_for_a_task_already_sending_then_does_nothing(mocked):
    reminder = make_reminder()
    locked = threading.Event()

    def other_task():
        # Holds the lock, "sends", and records the result a moment later.
        with transaction.atomic():
            row = Reminder.objects.select_for_update().get(pk=reminder.pk)
            locked.set()
            time.sleep(0.5)
            row.status = "sent"
            row.save(update_fields=["status"])
        connection.close()

    thread = threading.Thread(target=other_task)
    thread.start()
    try:
        assert locked.wait(10)
        started = time.monotonic()
        assert send_reminder.apply(args=(reminder.pk,)).get() is None
        assert time.monotonic() - started >= 0.3
    finally:
        thread.join()

    assert len(mocked.calls) == 0
    reminder.refresh_from_db()
    assert reminder.status == "sent"
