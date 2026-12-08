from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import ClinicSettingsView, ConversationViewSet

router = SimpleRouter()
router.register("conversations", ConversationViewSet)

urlpatterns = [
    *router.urls,
    path("settings/clinic/", ClinicSettingsView.as_view(), name="clinic-settings"),
]
