import os

os.environ.setdefault("DJANGO_SECRET_KEY", "test-only-secret-key")
os.environ.setdefault("SERVICE_TOKEN", "test-service-token")
os.environ.setdefault("MESSAGING_URL", "http://messaging.test")
os.environ.setdefault("MESSAGING_TOKEN", "test-messaging-token")
os.environ.setdefault("WEBAPP_ORIGIN", "http://localhost:5173")
os.environ.setdefault("POSTGRES_PASSWORD", "agendaodonto")

from .settings import *

CACHES = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}
