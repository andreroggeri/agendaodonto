import os

os.environ.setdefault("DJANGO_SECRET_KEY", "test-only-secret-key")
os.environ.setdefault("DENTIST_EMAIL", "dentist@example.com")
os.environ.setdefault("SERVICE_TOKEN", "test-service-token")
os.environ.setdefault("WEBAPP_ORIGIN", "http://localhost:5173")
os.environ.setdefault("POSTGRES_PASSWORD", "agendaodonto")

from .settings import *  # noqa: E402,F403
