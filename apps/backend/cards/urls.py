from rest_framework.routers import SimpleRouter

from .views import CardReadViewSet

router = SimpleRouter()
router.register("card-reads", CardReadViewSet)

urlpatterns = router.urls
