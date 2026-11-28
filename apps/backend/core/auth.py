"""Auth for a single-user app behind tinyauth.

- The Dentist: tinyauth puts her email in the `Remote-Email` header. Django trusts it
  and maps it to the one Dentist user (settings.DENTIST_EMAIL). Any other email is
  rejected. Used by the API (DRF) and by Django admin (middleware + backend).
- Messaging: sends `Authorization: Bearer <SERVICE_TOKEN>`, accepted only on
  /internal/ endpoints.

Anyone who reaches Django without the proxy can fake the header, so the network
must only let Traefik and messaging reach Django.
"""

import hmac

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.backends import RemoteUserBackend
from django.contrib.auth.middleware import RemoteUserMiddleware
from rest_framework import authentication, exceptions

REMOTE_EMAIL_META_KEY = "HTTP_REMOTE_EMAIL"


def normalize_email(email):
    return (email or "").strip().lower()


def get_dentist(email):
    """Return the Dentist user if `email` is the Dentist's, creating her on first use."""
    dentist_email = normalize_email(settings.DENTIST_EMAIL)  # required, never empty
    if normalize_email(email) != dentist_email:
        return None
    user, created = get_user_model().objects.get_or_create(
        username=dentist_email,
        defaults={"email": dentist_email, "is_staff": True, "is_superuser": True},
    )
    if created:
        user.set_unusable_password()
        user.save(update_fields=["password"])
    return user if user.is_active else None


class RemoteEmailAuthentication(authentication.BaseAuthentication):
    """DRF: authenticate the Dentist from the `Remote-Email` header."""

    def authenticate(self, request):
        email = normalize_email(request.META.get(REMOTE_EMAIL_META_KEY))
        if not email:
            return None  # 401
        user = get_dentist(email)
        if user is None:
            raise exceptions.PermissionDenied("This email is not allowed.")
        return (user, None)

    def authenticate_header(self, request):
        return "Remote-Email"


class RemoteEmailBackend(RemoteUserBackend):
    """Django admin: log the Dentist in from the `Remote-Email` header."""

    def authenticate(self, request, remote_user):
        return get_dentist(remote_user)

    def clean_username(self, username):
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

    def __str__(self):
        return "messaging-service"


class ServiceTokenAuthentication(authentication.BaseAuthentication):
    """DRF: `Authorization: Bearer <SERVICE_TOKEN>`. Use only on /internal/ views."""

    keyword = b"bearer"

    def authenticate(self, request):
        parts = authentication.get_authorization_header(request).split()
        if not parts or parts[0].lower() != self.keyword:
            return None  # 401
        expected = settings.SERVICE_TOKEN.encode()  # required, never empty
        if len(parts) != 2 or not hmac.compare_digest(parts[1], expected):
            raise exceptions.AuthenticationFailed("Invalid service token.")
        return (ServiceUser(), None)

    def authenticate_header(self, request):
        return "Bearer"
