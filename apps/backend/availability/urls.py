from django.urls import path
from rest_framework.routers import SimpleRouter

from .views import TimeOffViewSet, WorkingHoursView

router = SimpleRouter()
router.register("settings/time-off", TimeOffViewSet)

urlpatterns = [
    path("settings/working-hours/", WorkingHoursView.as_view(), name="working-hours"),
    *router.urls,
]
