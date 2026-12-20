from django.contrib import admin
from django.urls import include, path
from drf_spectacular.views import SpectacularAPIView

from conversations.views import InternalMessageIngestView
from core import views, whatsapp

api_patterns = [
    path("me/", views.MeView.as_view(), name="me"),
    path("schema/", SpectacularAPIView.as_view(), name="schema"),
    path("whatsapp/status/", whatsapp.WhatsAppStatusView.as_view(), name="whatsapp-status"),
    path("whatsapp/qr/", whatsapp.WhatsAppQrView.as_view(), name="whatsapp-qr"),
    path("whatsapp/logout/", whatsapp.WhatsAppLogoutView.as_view(), name="whatsapp-logout"),
    path("", include("dental_plans.urls")),
    path("", include("availability.urls")),
    path("", include("patients.urls")),
    path("", include("appointments.urls")),
    path("", include("reminders.urls")),
    path("", include("conversations.urls")),
    path("", include("cards.urls")),
]

internal_patterns = [
    path("ping/", views.InternalPingView.as_view(), name="internal-ping"),
    path("messages/ingest/", InternalMessageIngestView.as_view(), name="internal-messages-ingest"),
]

urlpatterns = [
    path("health/", views.health, name="health"),
    path("health/whatsapp/", whatsapp.health, name="health-whatsapp"),
    path("admin/", admin.site.urls),
    path("api/", include(api_patterns)),
    path("internal/", include(internal_patterns)),
]
