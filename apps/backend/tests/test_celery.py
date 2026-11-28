def test_celery_app_reads_django_settings(settings):
    from config.celery import app

    assert app.conf.broker_url == settings.CELERY_BROKER_URL
