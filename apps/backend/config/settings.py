"""Settings come from environment variables only. See docker-compose.yml for dev values."""

import os
from pathlib import Path

from celery.schedules import crontab
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent


def env_bool(name, default=False):
    return os.environ.get(name, str(default)).lower() in ("1", "true", "yes")


def required_env(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise ImproperlyConfigured(f"Environment variable {name} is required.")
    return value


def env_list(name, default=""):
    return [item.strip() for item in os.environ.get(name, default).split(",") if item.strip()]


SECRET_KEY = required_env("DJANGO_SECRET_KEY")
DEBUG = env_bool("DJANGO_DEBUG")
ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS")

# Shared token for messaging -> Django calls on /internal/ endpoints.
SERVICE_TOKEN = required_env("SERVICE_TOKEN")

# Django -> messaging calls. Messaging checks MESSAGING_TOKEN, a different token from SERVICE_TOKEN.
MESSAGING_URL = required_env("MESSAGING_URL").rstrip("/")
MESSAGING_TOKEN = required_env("MESSAGING_TOKEN")

# Optional internal AI service (OpenAI-compatible). When AI_BASE_URL is blank, AI features stay disabled.
AI_BASE_URL = os.environ.get("AI_BASE_URL", "").strip().rstrip("/")
AI_WHISPER_URL = os.environ.get("AI_WHISPER_URL", "").strip().rstrip("/")
AI_API_KEY = os.environ.get("AI_API_KEY", "").strip()
AI_MODEL = os.environ.get("AI_MODEL", "").strip()
AI_MODEL_REPLIES = os.environ.get("AI_MODEL_REPLIES", "").strip()
AI_MODEL_EXTRACTION = os.environ.get("AI_MODEL_EXTRACTION", "").strip()
AI_MODEL_VISION = os.environ.get("AI_MODEL_VISION", "").strip()
AI_MODEL_ASSISTANT = os.environ.get("AI_MODEL_ASSISTANT", "").strip()
AI_MODEL_EMBEDDINGS = os.environ.get("AI_MODEL_EMBEDDINGS", "").strip()
# Optional per-slot servers; blank uses AI_BASE_URL.
AI_BASE_URL_REPLIES = os.environ.get("AI_BASE_URL_REPLIES", "").strip().rstrip("/")
AI_BASE_URL_EXTRACTION = os.environ.get("AI_BASE_URL_EXTRACTION", "").strip().rstrip("/")
AI_BASE_URL_VISION = os.environ.get("AI_BASE_URL_VISION", "").strip().rstrip("/")
AI_BASE_URL_ASSISTANT = os.environ.get("AI_BASE_URL_ASSISTANT", "").strip().rstrip("/")
AI_BASE_URL_EMBEDDINGS = os.environ.get("AI_BASE_URL_EMBEDDINGS", "").strip().rstrip("/")
# Caps reasoning tokens per chat call (llama.cpp `thinking_budget_tokens`); blank sends no cap.
AI_THINKING_BUDGET_TOKENS = int(os.environ.get("AI_THINKING_BUDGET_TOKENS", "").strip() or 0) or None
AI_MODEL_WHISPER = os.environ.get("AI_MODEL_WHISPER", "whisper-1").strip() or "whisper-1"
# Scheduling actions on suggested-reply Drafts (#472). Off until the booking flow ships.
AI_SCHEDULING_ENABLED = env_bool("AI_SCHEDULING_ENABLED")

# Optional private store for Insurance card photos (Garage S3). Card capture is off unless the
# endpoint and both keys are set. See cards/photo_store.py.
CARD_PHOTOS_S3_ENDPOINT = os.environ.get("CARD_PHOTOS_S3_ENDPOINT", "").strip().rstrip("/")
CARD_PHOTOS_S3_BUCKET = os.environ.get("CARD_PHOTOS_S3_BUCKET", "").strip() or "agendaodonto-card-photos"
CARD_PHOTOS_S3_REGION = os.environ.get("CARD_PHOTOS_S3_REGION", "").strip() or "garage"
CARD_PHOTOS_S3_ACCESS_KEY_ID = os.environ.get("CARD_PHOTOS_S3_ACCESS_KEY_ID", "").strip()
CARD_PHOTOS_S3_SECRET_ACCESS_KEY = os.environ.get("CARD_PHOTOS_S3_SECRET_ACCESS_KEY", "").strip()

WEBAPP_ORIGIN = os.environ.get("WEBAPP_ORIGIN", "")
CORS_ALLOWED_ORIGINS = [WEBAPP_ORIGIN] if WEBAPP_ORIGIN else []
CORS_ALLOW_CREDENTIALS = True
CSRF_TRUSTED_ORIGINS = env_list("DJANGO_CSRF_TRUSTED_ORIGINS")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.postgres",
    "corsheaders",
    "rest_framework",
    "django_filters",
    "drf_spectacular",
    "core",
    "dental_plans",
    "availability",
    "patients",
    "appointments",
    "reminders",
    "ai",
    "conversations",
    "cards",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "corsheaders.middleware.CorsMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "core.auth.RemoteEmailMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

AUTHENTICATION_BACKENDS = ["core.auth.RemoteEmailBackend"]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "HOST": os.environ.get("POSTGRES_HOST", "localhost"),
        "PORT": os.environ.get("POSTGRES_PORT", "5432"),
        "NAME": os.environ.get("POSTGRES_DB", "agendaodonto"),
        "USER": os.environ.get("POSTGRES_USER", "agendaodonto"),
        "PASSWORD": os.environ.get("POSTGRES_PASSWORD", ""),
        "CONN_MAX_AGE": 60,
        "CONN_HEALTH_CHECKS": True,
    }
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

LANGUAGE_CODE = "pt-br"
TIME_ZONE = "America/Sao_Paulo"
USE_I18N = True
USE_TZ = True

STATIC_URL = "static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["core.auth.RemoteEmailAuthentication"],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    # JSON only: the header auth rides on a cookie, so form posts from other sites would be
    # CSRF. JSON from another origin needs a CORS preflight, which we refuse.
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_FILTER_BACKENDS": ["django_filters.rest_framework.DjangoFilterBackend"],
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
}

SPECTACULAR_SETTINGS = {
    "TITLE": "Agenda Odonto API",
    "VERSION": "1.0.0",
    "SERVE_PERMISSIONS": ["rest_framework.permissions.IsAuthenticated"],
    "SERVE_INCLUDE_SCHEMA": False,
    # Separate request/response components, so read-only fields stay out of request types.
    "COMPONENT_SPLIT_REQUEST": True,
    # Named by model, so Reminder's own status (#222) does not collide with it as "StatusEnum".
    "ENUM_NAME_OVERRIDES": {
        "AppointmentStatusEnum": "appointments.models.Appointment.Status",
        "ReminderStatusEnum": "reminders.planning.ReminderStatus",
        "WhatsAppSessionStateEnum": "core.whatsapp.SESSION_STATES",
        "MessagingErrorCodeEnum": "core.whatsapp.ERROR_CODES",
        "ChatMessageSourceEnum": "conversations.models.ChatMessage.Source",
        "TranscriptStatusEnum": "conversations.models.ChatMessage.TranscriptStatus",
        "SexEnum": "patients.models.Patient.Sex",
        "CardReadStatusEnum": "cards.models.CardRead.Status",
        "CardReadMatchKindEnum": "cards.models.CardRead.MatchKind",
        "CardReviewErrorCodeEnum": "cards.serializers.REVIEW_ERROR_CODES",
        "ConversationFilterEnum": "conversations.filters.InboxFilter",
        "ReplyErrorCodeEnum": "conversations.serializers.REPLY_ERROR_CODES",
        "SuggestedReplyStatusEnum": "conversations.models.SuggestedReply.Status",
        "SchedulingActionTypeEnum": "conversations.serializers.ACTION_TYPES",
        "SuggestedReplyActionOutcomeEnum": "conversations.models.SuggestedReply.ActionOutcome",
    },
}

CELERY_BROKER_URL = os.environ.get("CELERY_BROKER_URL", "redis://localhost:6379/0")
# Shared across processes, for small counters (e.g. unfinished card reads). Same Redis as Celery.
CACHES = {"default": {"BACKEND": "django.core.cache.backends.redis.RedisCache", "LOCATION": CELERY_BROKER_URL}}
CELERY_TIMEZONE = TIME_ZONE
CELERY_TASK_ROUTES = {
    "ai.*": {"queue": "ai"},
    "conversations.tasks.transcribe_voice_note": {"queue": "ai"},
    "conversations.tasks.index_dentist_reply": {"queue": "ai"},
    "conversations.tasks.generate_suggested_reply": {"queue": "ai"},
    "cards.tasks.read_insurance_card": {"queue": "ai"},
}
CELERY_BEAT_SCHEDULE = {
    "send-due-reminders": {"task": "reminders.tasks.send_due_reminders", "schedule": 1},
    # Default queue, not `ai`.
    "delete-expired-card-photos": {
        "task": "cards.tasks.delete_expired_card_photos",
        "schedule": crontab(hour=4, minute=0),
    },
}

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": os.environ.get("DJANGO_LOG_LEVEL", "INFO")},
}
