def test_celery_app_reads_django_settings(settings):
    from config.celery import app

    assert app.conf.broker_url == settings.CELERY_BROKER_URL


def test_beat_sends_due_reminders_every_5_minutes():
    from config.celery import app

    app.loader.import_default_modules()
    schedule = app.conf.beat_schedule["send-due-reminders"]
    assert schedule == {"task": "reminders.tasks.send_due_reminders", "schedule": 300}
    assert schedule["task"] in app.tasks


def test_ai_tasks_route_to_ai_queue_and_reminders_stay_default():
    from config.celery import app

    ai_route = app.amqp.router.route({}, "ai.tasks.generate_reply")
    reminder_route = app.amqp.router.route({}, "reminders.tasks.send_reminder")

    assert ai_route["queue"].name == "ai"
    assert reminder_route["queue"].name == "celery"


def test_beat_deletes_expired_card_photos_daily_on_the_default_queue():
    from celery.schedules import crontab

    from config.celery import app

    app.loader.import_default_modules()
    schedule = app.conf.beat_schedule["delete-expired-card-photos"]
    assert schedule["task"] == "cards.tasks.delete_expired_card_photos"
    assert schedule["schedule"] == crontab(hour=4, minute=0)
    assert schedule["task"] in app.tasks
    assert app.amqp.router.route({}, schedule["task"])["queue"].name == "celery"
