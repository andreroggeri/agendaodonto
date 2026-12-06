"""The pure planning core: one Appointment, its Reminder rules, its Reminders and `now` in, changes out.

Covers every planning bullet of "Reminder behaviour" in docs/specs/phase-1.md. No database.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from reminders.planning import UNSENT, ReminderChange, ReminderStatus, count_changes, plan_reminders, preview_bucket

SP = ZoneInfo("America/Sao_Paulo")
NOW = datetime(2026, 12, 1, 8, 0, tzinfo=SP)
DAY_BEFORE = 24 * 60
HOUR_BEFORE = 60


@dataclass
class Appointment:
    start: datetime
    status: str = "pending"


@dataclass
class Rule:
    id: int
    lead_minutes: int


@dataclass
class Reminder:
    rule_id: int
    due_at: datetime
    status: str
    pk: int = 0


def at(day, hour, minute=0):
    return datetime(2026, 12, day, hour, minute, tzinfo=SP)


def plan(appointment, rules, reminders=()):
    return plan_reminders(appointment, rules, list(reminders), NOW)


class TestPlanning:
    def test_one_planned_reminder_per_rule_due_at_start_minus_lead_time(self):
        changes = plan(Appointment(at(10, 14, 30)), [Rule(1, DAY_BEFORE), Rule(2, HOUR_BEFORE)])

        assert changes == [
            ReminderChange(rule_id=1, due_at=at(9, 14, 30), status="planned", before=None),
            ReminderChange(rule_id=2, due_at=at(10, 13, 30), status="planned", before=None),
        ]

    def test_no_rules_no_reminders(self):
        assert plan(Appointment(at(10, 14)), []) == []

    def test_planning_again_without_edits_changes_nothing(self):
        reminders = [Reminder(1, at(9, 14), "planned")]

        assert plan(Appointment(at(10, 14)), [Rule(1, DAY_BEFORE)], reminders) == []

    def test_ignores_reminders_of_rules_it_was_not_given(self):
        reminders = [Reminder(1, at(9, 14), "planned"), Reminder(2, at(1, 1), "planned")]

        assert plan(Appointment(at(10, 14)), [Rule(1, DAY_BEFORE)], reminders) == []


class TestNeverSendLate:
    def test_created_closer_than_the_lead_time_is_skipped(self):
        changes = plan(Appointment(at(1, 10)), [Rule(1, DAY_BEFORE), Rule(2, HOUR_BEFORE)])

        assert [(c.rule_id, c.status) for c in changes] == [(1, "skipped"), (2, "planned")]
        assert changes[0].due_at == datetime(2026, 11, 30, 10, tzinfo=SP)  # still recorded

    def test_due_exactly_now_is_still_planned(self):
        [change] = plan(Appointment(NOW + timedelta(hours=1)), [Rule(1, HOUR_BEFORE)])

        assert change.status == "planned"

    def test_a_planned_reminder_that_just_came_due_is_left_for_the_sweep(self):
        # Due at 07:55, not sent yet. Confirming the Appointment must not skip it.
        reminders = [Reminder(1, at(1, 7, 55), "planned")]

        assert plan(Appointment(at(1, 8, 55), status="confirmed"), [Rule(1, HOUR_BEFORE)], reminders) == []


class TestMoved:
    def test_unsent_reminders_are_re_planned(self):
        before = Reminder(1, at(9, 14), "planned")

        changes = plan(Appointment(at(12, 9)), [Rule(1, DAY_BEFORE)], [before])

        assert changes == [ReminderChange(rule_id=1, due_at=at(11, 9), status="planned", before=before)]

    def test_skipped_if_now_past_due(self):
        before = Reminder(1, at(9, 14), "planned")

        [change] = plan(Appointment(at(1, 12)), [Rule(1, DAY_BEFORE)], [before])

        assert (change.due_at, change.status) == (datetime(2026, 11, 30, 12, tzinfo=SP), "skipped")

    def test_a_skipped_reminder_moved_far_enough_is_planned_again(self):
        before = Reminder(1, datetime(2026, 11, 30, 12, tzinfo=SP), "skipped")

        [change] = plan(Appointment(at(12, 9)), [Rule(1, DAY_BEFORE)], [before])

        assert (change.due_at, change.status) == (at(11, 9), "planned")

    def test_sent_reminders_are_not_touched(self):
        reminders = [
            Reminder(1, at(9, 14), "sent"),
            Reminder(2, at(10, 13), "no_whatsapp"),
            Reminder(3, at(10, 13), "failed"),
        ]
        rules = [Rule(1, DAY_BEFORE), Rule(2, HOUR_BEFORE), Rule(3, HOUR_BEFORE)]

        assert plan(Appointment(at(12, 9)), rules, reminders) == []


class TestCancelled:
    def test_unsent_reminders_are_cancelled(self):
        reminders = [Reminder(1, at(9, 14), "planned"), Reminder(2, at(1, 7), "skipped")]

        rules = [Rule(1, DAY_BEFORE), Rule(2, 9 * DAY_BEFORE + 7 * 60)]

        changes = plan(Appointment(at(10, 14), "cancelled"), rules, reminders)

        assert [(c.rule_id, c.status) for c in changes] == [(1, "cancelled"), (2, "cancelled")]

    def test_sent_reminders_stay_sent(self):
        reminders = [Reminder(1, at(9, 14), "sent")]

        assert plan(Appointment(at(10, 14), "cancelled"), [Rule(1, DAY_BEFORE)], reminders) == []

    def test_created_cancelled_still_gets_one_cancelled_reminder_per_rule(self):
        [change] = plan(Appointment(at(10, 14), "cancelled"), [Rule(1, DAY_BEFORE)])

        assert (change.due_at, change.status) == (at(9, 14), "cancelled")

    def test_moved_while_cancelled_stays_cancelled_with_the_new_due_time(self):
        before = Reminder(1, at(9, 14), "cancelled")

        [change] = plan(Appointment(at(12, 9), "cancelled"), [Rule(1, DAY_BEFORE)], [before])

        assert (change.due_at, change.status) == (at(11, 9), "cancelled")

    def test_back_to_pending_is_re_planned(self):
        before = Reminder(1, at(9, 14), "cancelled")

        [change] = plan(Appointment(at(10, 14), "pending"), [Rule(1, DAY_BEFORE)], [before])

        assert change.status == "planned"

    def test_back_to_confirmed_is_re_planned_and_skipped_if_past_due(self):
        before = Reminder(1, at(1, 7), "cancelled")

        [change] = plan(Appointment(at(1, 8, 30), "confirmed"), [Rule(1, HOUR_BEFORE)], [before])

        assert change.status == "skipped"


class TestNoShow:
    def test_no_change(self):
        reminders = [Reminder(1, at(9, 14), "planned"), Reminder(2, at(10, 13), "sent")]

        assert plan(Appointment(at(12, 9), "no_show"), [Rule(1, DAY_BEFORE), Rule(2, HOUR_BEFORE)], reminders) == []

    def test_creates_no_reminders(self):
        assert plan(Appointment(at(12, 9), "no_show"), [Rule(1, DAY_BEFORE)]) == []


class TestRuleLeadTimeChanged:
    """The same core re-plans when a rule's lead time changes (#223 builds its preview on this)."""

    def test_unsent_reminders_get_the_new_due_time(self):
        before = Reminder(1, at(9, 14), "planned")

        [change] = plan(Appointment(at(10, 14)), [Rule(1, 2 * 60)], [before])

        assert (change.due_at, change.status) == (at(10, 12), "planned")


def test_unsent_and_final_statuses():
    assert UNSENT == {"planned", "skipped", "cancelled"}
    assert set(ReminderStatus.values) - UNSENT == {"sent", "no_whatsapp", "failed"}


class TestPreviewBuckets:
    """How a change is counted in the rule-change preview."""

    @pytest.mark.parametrize(
        ("before", "after", "bucket"),
        [
            (None, "planned", "planned"),
            ("skipped", "planned", "planned"),
            ("cancelled", "planned", "planned"),
            ("planned", "planned", "rescheduled"),
            (None, "skipped", "skipped"),
            ("planned", "skipped", "skipped"),
            ("planned", "cancelled", "cancelled"),
            # Stays unsent: written, not counted.
            ("skipped", "skipped", None),
            ("skipped", "cancelled", None),
            ("cancelled", "skipped", None),
            ("cancelled", "cancelled", None),
            (None, "cancelled", None),
        ],
    )
    def test_bucket(self, before, after, bucket):
        change = ReminderChange(1, at(9, 14), after, before and Reminder(1, at(9, 10), before))

        assert preview_bucket(change) == bucket

    def test_counts_every_bucket(self):
        changes = [
            ReminderChange(1, at(9, 14), "planned", Reminder(1, at(9, 10), "planned")),
            ReminderChange(1, at(9, 14), "planned", Reminder(1, at(9, 10), "planned")),
            ReminderChange(1, at(9, 14), "skipped", None),
            ReminderChange(1, at(9, 14), "skipped", Reminder(1, at(9, 10), "skipped")),
        ]

        assert count_changes(changes) == {"planned": 0, "rescheduled": 2, "skipped": 1, "cancelled": 0}
