from rest_framework import viewsets

from .models import DentalPlan
from .serializers import DentalPlanSerializer


class DentalPlanViewSet(viewsets.ModelViewSet):
    queryset = DentalPlan.objects.all()
    serializer_class = DentalPlanSerializer
