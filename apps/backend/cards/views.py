import logging
from collections.abc import Callable
from functools import partial
from typing import Any, cast

from botocore.exceptions import BotoCoreError, ClientError
from django.http import Http404, HttpResponse
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiResponse, extend_schema
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response

from . import photo_store, review, tasks
from .models import CardRead
from .serializers import CardReadSaveSerializer, CardReadSerializer, CardReviewErrorSerializer

logger = logging.getLogger(__name__)

REVIEW_RESPONSES = {
    200: CardReadSerializer,
    400: OpenApiResponse(CardReviewErrorSerializer, description="The read can't be saved as it is."),
    409: OpenApiResponse(CardReviewErrorSerializer, description="The read was already reviewed."),
}


def _review(do: Callable[[int], CardRead], read_id: int, ok: int = status.HTTP_200_OK) -> Response:
    try:
        read = do(read_id)
    except review.ReviewRefused as refused:
        code = status.HTTP_409_CONFLICT if refused.conflict else status.HTTP_400_BAD_REQUEST
        return Response({"code": refused.code, "detail": refused.detail}, status=code)
    return Response(CardReadSerializer(read).data, status=ok)


class CardReadViewSet(viewsets.GenericViewSet):
    """Dentist-authenticated review of Insurance card reads. Reads are listed in the Mensagens thread."""

    queryset = CardRead.objects.select_related("patient__dental_plan", "dental_plan").prefetch_related(
        "candidates__dental_plan"
    )
    serializer_class = CardReadSerializer
    pagination_class = None
    filter_backends = []
    http_method_names = ["get", "post", "head", "options"]

    @extend_schema(
        operation_id="api_card_reads_photo",
        responses={(200, "image/*"): OpenApiTypes.BINARY, 404: OpenApiResponse(description="Photo expired.")},
    )
    @action(detail=True, methods=["get"], url_path="photo")
    def photo(self, request: Request, pk: str | None = None) -> HttpResponse:
        read = self.get_object()
        if not read.photo_key or not photo_store.is_enabled():
            raise Http404
        try:
            stored = photo_store.get(read.photo_key)
        except (BotoCoreError, ClientError) as exc:
            logger.warning("Card photo for read %s unavailable: %s", read.pk, type(exc).__name__)
            raise Http404 from None
        if stored is None:
            raise Http404
        data, raw_type = stored
        content_type = raw_type.split(";")[0].strip().lower()
        # Only raster images go out inline; anything else (SVG can carry script) is treated as missing.
        if not content_type.startswith("image/") or content_type.startswith("image/svg"):
            raise Http404
        response = HttpResponse(data, content_type=content_type)
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        return response

    @extend_schema(operation_id="api_card_reads_save", request=CardReadSaveSerializer, responses=REVIEW_RESPONSES)
    @action(detail=True, methods=["post"], url_path="save")
    def save_read(self, request: Request, pk: str | None = None) -> Response:
        read_id = self.get_object().pk
        body = CardReadSaveSerializer(data=request.data)
        if not body.is_valid():
            detail = "Pedido inválido. Recarregue a página e tente de novo."
            return Response({"code": "invalid_request", "detail": detail}, status=status.HTTP_400_BAD_REQUEST)
        data = cast(dict[str, Any], body.validated_data)
        new_patient = data.get("new_patient")
        save = partial(
            review.save_to_patient,
            patient_id=data.get("patient_id"),
            new_patient_sex=new_patient["sex"] if new_patient else None,
            values=data.get("values"),
        )
        return _review(save, read_id)

    @extend_schema(operation_id="api_card_reads_ignore", request=None, responses=REVIEW_RESPONSES)
    @action(detail=True, methods=["post"], url_path="ignore")
    def ignore(self, request: Request, pk: str | None = None) -> Response:
        return _review(review.ignore, self.get_object().pk)

    @extend_schema(
        operation_id="api_card_reads_retry",
        request=None,
        responses={
            202: CardReadSerializer,
            400: OpenApiResponse(CardReviewErrorSerializer, description="The read can't be retried."),
            409: OpenApiResponse(CardReviewErrorSerializer, description="The read didn't fail."),
        },
    )
    @action(detail=True, methods=["post"], url_path="retry")
    def retry(self, request: Request, pk: str | None = None) -> Response:
        return _review(tasks.retry_card_read, self.get_object().pk, ok=status.HTTP_202_ACCEPTED)
