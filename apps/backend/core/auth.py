"""Auth behind tinyauth.

- Users: tinyauth puts the signed-in email in the `Remote-Email` header. Django trusts
  any email tinyauth sends and creates the user on first request. tinyauth's allowlist
  is the only access control. Every user is a superuser; all see the same practice.
  Used by the API (DRF) and by Django admin (middleware + backend).
- Messaging: sends `Authorization: Bearer <SERVICE_TOKEN>`, accepted only on
  /internal/ endpoints.

Anyone who reaches Django without the proxy can send any email and gets full access,
so the network must only let Traefik and messaging reach Django.
"""

import hmac

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.backends import RemoteUserBackend
from django.contrib.auth.middleware import RemoteUserMiddleware
from django.contrib.auth.models import AbstractUser
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.http import HttpRequest
from rest_framework import authentication, exceptions
from rest_framework.request import Request

REMOTE_EMAIL_META_KEY = "HTTP_REMOTE_EMAIL"


def normalize_email(email: str | None) -> str:
    return (email or "").strip().lower()


def get_or_create_user(email: str | None) -> AbstractUser | None:
    """Return the active user for `email`, creating it on first use. None if invalid."""
    email = normalize_email(email)
    User = get_user_model()
    max_length = User._meta.get_field(User.USERNAME_FIELD).max_length
    try:
        validate_email(email)
    except ValidationError:
        return None
    if max_length is not None and len(email) > max_length:
        return None
    user, created = User.objects.get_or_create(
        username=email,
        defaults={"email": email, "is_staff": True, "is_superuser": True},
    )
    if created:
        user.set_unusable_password()
        user.save(update_fields=["password"])
    return user if user.is_active else None


class RemoteEmailAuthentication(authentication.BaseAuthentication):
    """DRF: authenticate the user from the `Remote-Email` header."""

    def authenticate(self, request: Request) -> tuple[AbstractUser, None] | None:
        email = normalize_email(request.META.get(REMOTE_EMAIL_META_KEY))
        if not email:
            return None  # 401
        user = get_or_create_user(email)
        if user is None:
            raise exceptions.PermissionDenied("Invalid or deactivated user.")
        return (user, None)

    def authenticate_header(self, request: Request) -> str:
        return "Remote-Email"


class RemoteEmailBackend(RemoteUserBackend):
    """Django admin: log the user in from the `Remote-Email` header."""

    # Django binds credentials by keyword, so `remote_user` replaces the stub's username/password.
    def authenticate(  # ty: ignore[incompatible-method-override]
        self, request: HttpRequest | None, remote_user: str
    ) -> AbstractUser | None:
        return get_or_create_user(remote_user)

    def clean_username(self, username: str) -> str:
        return normalize_email(username)


class RemoteEmailMiddleware(RemoteUserMiddleware):
    header = REMOTE_EMAIL_META_KEY


class ServiceUser:
    """The messaging service, authenticated by the shared token. Not a database user."""

    is_authenticated = True
    is_anonymous = False
    is_staff = False
    is_superuser = False
    pk = None

    def __str__(self) -> str:
        return "messaging-service"


class ServiceTokenAuthentication(authentication.BaseAuthentication):
    """DRF: `Authorization: Bearer <SERVICE_TOKEN>`. Use only on /internal/ views."""

    keyword = b"bearer"

    def authenticate(self, request: Request) -> tuple[ServiceUser, None] | None:
        parts = authentication.get_authorization_header(request).split()
        if not parts or parts[0].lower() != self.keyword:
            return None  # 401
        expected = settings.SERVICE_TOKEN.encode()  # required, never empty
        if len(parts) != 2 or not hmac.compare_digest(parts[1], expected):
            raise exceptions.AuthenticationFailed("Invalid service token.")
        return (ServiceUser(), None)

    def authenticate_header(self, request: Request) -> str:
        return "Bearer"
