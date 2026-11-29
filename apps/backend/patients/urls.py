from rest_framework.routers import SimpleRouter

from .views import PatientViewSet

router = SimpleRouter()
router.register("patients", PatientViewSet)

urlpatterns = router.urls
