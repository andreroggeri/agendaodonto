from django.urls import path
from rest_framework.response import Response
from rest_framework.views import APIView

from config.urls import urlpatterns as project_urlpatterns


class EchoView(APIView):
    """Test-only view with the default API auth and parsers."""

    def post(self, request):
        return Response(request.data)


urlpatterns = [*project_urlpatterns, path("api/test-echo/", EchoView.as_view())]
