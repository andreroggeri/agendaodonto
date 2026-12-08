import pytest
from django.core.exceptions import ImproperlyConfigured

from config.settings import required_env


def test_required_env_returns_the_value(monkeypatch):
    monkeypatch.setenv("SOME_SETTING", "value")

    assert required_env("SOME_SETTING") == "value"


@pytest.mark.parametrize("value", [None, "", "   "])
def test_required_env_fails_when_missing_or_blank(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("SOME_SETTING", raising=False)
    else:
        monkeypatch.setenv("SOME_SETTING", value)

    with pytest.raises(ImproperlyConfigured, match="SOME_SETTING"):
        required_env("SOME_SETTING")


def test_ai_settings_default_to_disabled(settings):
    assert settings.AI_BASE_URL == ""
    assert settings.AI_API_KEY == ""
    assert settings.AI_MODEL == ""
    assert settings.CELERY_TASK_ROUTES["ai.*"] == {"queue": "ai"}
    assert settings.CELERY_TASK_ROUTES["conversations.tasks.transcribe_voice_note"] == {"queue": "ai"}
    assert settings.CELERY_TASK_ROUTES["conversations.tasks.index_dentist_reply"] == {"queue": "ai"}
    assert all(route == {"queue": "ai"} for route in settings.CELERY_TASK_ROUTES.values())
