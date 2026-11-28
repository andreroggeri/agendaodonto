from rest_framework import viewsets

from .filters import AppointmentFilter
from .models import Appointment
from .serializers import AppointmentSerializer


class AppointmentViewSet(viewsets.ModelViewSet):
    queryset = Appointment.objects.select_related("patient__dental_plan")
    serializer_class = AppointmentSerializer
    filterset_class = AppointmentFilter
    # Not paginated: the Agenda always asks for a date range, and a week holds a few dozen.
    pagination_class = None
    # No delete in Phase 1: a cancelled Appointment keeps status "cancelled".
    http_method_names = ["get", "post", "put", "patch", "head", "options"]
