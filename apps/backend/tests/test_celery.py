def test_celery_app_reads_django_settings(settings):
    from config.celery import app

    assert app.conf.broker_url == settings.CELERY_BROKER_URL


def test_beat_sends_due_reminders_every_5_minutes():
    from config.celery import app

    schedule = app.conf.beat_schedule["send-due-reminders"]
    assert schedule == {"task": "reminders.tasks.send_due_reminders", "schedule": 300}
    assert schedule["task"] in app.tasks
