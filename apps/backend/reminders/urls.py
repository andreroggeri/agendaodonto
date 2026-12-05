from rest_framework.routers import SimpleRouter

from .views import ReminderRuleViewSet

router = SimpleRouter()
router.register("reminder-rules", ReminderRuleViewSet)

urlpatterns = router.urls
