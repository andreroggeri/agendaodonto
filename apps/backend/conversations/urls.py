from rest_framework.routers import SimpleRouter

from .views import ConversationViewSet

router = SimpleRouter()
router.register("conversations", ConversationViewSet)

urlpatterns = router.urls
