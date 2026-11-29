from rest_framework.routers import SimpleRouter

from .views import DentalPlanViewSet

router = SimpleRouter()
router.register("dental-plans", DentalPlanViewSet)

urlpatterns = router.urls
