from django.db.models import ProtectedError
from rest_framework import status, viewsets
from rest_framework.request import Request
from rest_framework.response import Response

from .models import DentalPlan
from .serializers import DentalPlanSerializer


class DentalPlanViewSet(viewsets.ModelViewSet):
    queryset = DentalPlan.objects.all()
    serializer_class = DentalPlanSerializer

    def destroy(self, request: Request, *args: object, **kwargs: object) -> Response:
        plan = self.get_object()
        try:
            plan.delete()
        except ProtectedError:
            # Patients keep their plan (on_delete=PROTECT); the Dentist moves them first.
            count = plan.patients.count()
            if count == 1:
                detail = "Este convênio tem 1 paciente. Troque o convênio desse paciente antes de excluir."
            else:
                detail = f"Este convênio tem {count} pacientes. Troque o convênio desses pacientes antes de excluir."
            return Response({"detail": detail}, status=status.HTTP_409_CONFLICT)
        return Response(status=status.HTTP_204_NO_CONTENT)
