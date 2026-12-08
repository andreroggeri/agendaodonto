"""Auth behind tinyauth.

- Users: tinyauth puts the signed-in email in the `Remote-Email` header. Django trusts
  any email tinyauth sends and creates the user on first request. tinyauth's allowlist
  is the only access control. Every user is a superuser; all see the same practice.
  Used by the API (DRF) and by Django admin (middleware + backend).
- Name: tinyauth also sends the display name in `Remote-Name` (from Pocket ID). The
  middleware runs on every path (API and admin) and saves it on the user (first word in
  first_name, the rest in last_name) when it changed. Missing or empty keeps the stored
  name. Email stays the identity.
- Messaging: sends `Authorization: Bearer <SERVICE_TOKEN>`, accepted only on
  /internal/ endpoints.

Anyone who reaches Django without the proxy can send any email and gets full access,
so the network must only let Traefik and messaging reach Django.
"""

import contextlib
import hmac
from collections.abc import Mapping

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
REMOTE_NAME_META_KEY = "HTTP_REMOTE_NAME"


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


def remote_name(meta: Mapping[str, str]) -> str:
    """The `Remote-Name` header, whitespace collapsed. Empty if missing."""
    name = meta.get(REMOTE_NAME_META_KEY) or ""
    # WSGI hands us header bytes decoded as latin-1. Undo that if they were UTF-8.
    with contextlib.suppress(UnicodeError):
        name = name.encode("latin-1").decode("utf-8")
    return " ".join(name.split())


def sync_name(user: AbstractUser, meta: Mapping[str, str]) -> None:
    """Save the `Remote-Name` header on the user. Writes only when the name changed."""
    name = remote_name(meta)
    if not name:
        return
    first, _, last = name.partition(" ")
    User = get_user_model()
    first = first[: User._meta.get_field("first_name").max_length]
    last = last[: User._meta.get_field("last_name").max_length]
    if (user.first_name, user.last_name) != (first, last):
        user.first_name, user.last_name = first, last
        user.save(update_fields=["first_name", "last_name"])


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

    def process_request(self, request: HttpRequest) -> None:
        # The one place the name is saved: this runs before DRF on /api/ too.
        super().process_request(request)
        # The user model is an AbstractUser; the isinstance check narrows the type for ty.
        if request.META.get(self.header) and isinstance(request.user, AbstractUser) and request.user.is_authenticated:
            sync_name(request.user, request.META)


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
