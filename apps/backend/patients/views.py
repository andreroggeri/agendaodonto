from rest_framework import pagination, viewsets

from .filters import PatientFilter
from .models import Patient
from .serializers import PatientSerializer


class PatientPagination(pagination.PageNumberPagination):
    page_size = 50
    page_size_query_param = "page_size"
    max_page_size = 200


class PatientViewSet(viewsets.ModelViewSet):
    queryset = Patient.objects.select_related("dental_plan")
    serializer_class = PatientSerializer
    filterset_class = PatientFilter
    pagination_class = PatientPagination
    # No delete in Phase 1.
    http_method_names = ["get", "post", "put", "patch", "head", "options"]
