from datetime import timedelta

from django.db import models
from django.utils import timezone

from conversations.models import ChatMessage
from dental_plans.models import DentalPlan
from patients.models import Patient

# A retry run is one OCR pass and one vision call, but may wait behind a backlog on the one-at-a-time
# ai worker. One still "retrying" after this was lost.
RETRY_STALE_AFTER = timedelta(minutes=30)


class CardRead(models.Model):
    """What was read from one Insurance card photo, and the Patient it seems to belong to.

    The Dentist reviews it before anything is saved to a Patient.
    """

    class Status(models.TextChoices):
        PENDING = "pending", "Pendente"
        SAVED = "saved", "Salvo"
        IGNORED = "ignored", "Ignorado"
        FAILED = "failed", "Falhou"

    class MatchKind(models.TextChoices):
        NONE = "", "Sem busca"
        CARD_NUMBER = "card_number", "Número da carteirinha"
        NAME = "name", "Nome no telefone da conversa"
        TIE = "tie", "Empate"
        NEW = "new", "Novo paciente"

    message = models.OneToOneField(ChatMessage, on_delete=models.CASCADE, related_name="card_read")
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.PENDING, db_index=True)
    # Saved by the pipeline because the matched Patient already had these values ("já cadastrado").
    auto_saved = models.BooleanField(default=False)

    # Read from the card. plan_name is one of the Dental plan names, or "outra".
    plan_name = models.CharField(max_length=100, blank=True)
    plan_text_read = models.CharField(max_length=200, blank=True)
    # SET_NULL: deleting a Dental plan keeps the read.
    dental_plan = models.ForeignKey(
        DentalPlan, null=True, blank=True, on_delete=models.SET_NULL, related_name="card_reads"
    )
    card_number = models.CharField(max_length=50, blank=True)
    beneficiary_name = models.CharField(max_length=200, blank=True)
    birth_date = models.DateField(null=True, blank=True)
    expiry = models.DateField(null=True, blank=True)
    product = models.CharField(max_length=200, blank=True)
    sex_guess = models.CharField(max_length=1, choices=Patient.Sex.choices, blank=True)

    # Match result. patient is set for CARD_NUMBER and NAME, candidates for TIE.
    match_kind = models.CharField(max_length=16, choices=MatchKind.choices, blank=True, default=MatchKind.NONE)
    patient = models.ForeignKey(Patient, null=True, blank=True, on_delete=models.SET_NULL, related_name="card_reads")
    candidates = models.ManyToManyField(Patient, blank=True, related_name="card_read_ties")

    # Key in the card photo store. Cleared when the photo is deleted or expires.
    photo_key = models.CharField(max_length=255, blank=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    # Tentar novamente queued a failed read again; cleared when that run ends.
    retrying = models.BooleanField(default=False)
    # Metadata only (an error class or code), never card content.
    error = models.CharField(max_length=200, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"CardRead {self.pk} ({self.status})"

    @property
    def is_retrying(self) -> bool:
        """A retry is queued or running. A lost run (worker restart) stops counting after RETRY_STALE_AFTER."""
        return self.retrying and self.updated_at > timezone.now() - RETRY_STALE_AFTER
