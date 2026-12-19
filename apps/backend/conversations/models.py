from typing import TYPE_CHECKING, Any

from django.db import models
from pgvector.django import VectorField
from rest_framework.exceptions import ValidationError

from appointments.models import Appointment
from patients.models import Patient
from patients.serializers import to_e164

if TYPE_CHECKING:
    from django.db.models.manager import RelatedManager

WHATSAPP_USER_JID_SUFFIX = "@s.whatsapp.net"
AUDIO_MESSAGE_TYPE = "audioMessage"
# Its caption, if any, is stored as the ChatMessage text.
IMAGE_MESSAGE_TYPE = "imageMessage"


def _try_e164(raw: str) -> str | None:
    try:
        return to_e164(raw)
    except ValidationError:
        return None


def normalize_phone(raw: str | None) -> str:
    """Normalize a phone to Patient.phone's E.164 format, upgrading 12-digit BR WhatsApp mobiles."""
    value = (raw or "").strip()
    if not value:
        return ""
    if (parsed := _try_e164(value)) is not None:
        return parsed
    digits = "".join(ch for ch in value if ch.isdigit())
    if len(digits) == 12 and digits.startswith("55") and (with_nine := _try_e164(f"+{digits[:4]}9{digits[4:]}")):
        return with_nine
    return value


def resolve_phone(phone: str | None, remote_jid: str) -> str:
    if normalized := normalize_phone(phone):
        return normalized
    if remote_jid.endswith(WHATSAPP_USER_JID_SUFFIX):
        digits = remote_jid.removesuffix(WHATSAPP_USER_JID_SUFFIX).split(":", 1)[0]
        return normalize_phone(f"+{digits}" if digits else "")
    return ""


class Conversation(models.Model):
    """A 1:1 WhatsApp conversation keyed by remote_jid; linked dynamically to Patients by phone."""

    remote_jid = models.CharField(max_length=128, unique=True)
    phone = models.CharField(max_length=32, blank=True, default="", db_index=True)
    push_name = models.CharField(max_length=255, blank=True, default="")
    muted = models.BooleanField(default=False, db_index=True)
    awaiting_reply = models.BooleanField(default=False, db_index=True)
    last_message_at = models.DateTimeField(null=True, blank=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    if TYPE_CHECKING:
        messages: RelatedManager["ChatMessage"]
        style_examples: RelatedManager["StyleExample"]
        suggested_replies: RelatedManager["SuggestedReply"]

    class Meta:
        ordering = ["-last_message_at", "-id"]

    def __str__(self) -> str:
        return self.push_name or self.phone or self.remote_jid

    def matched_patients(self) -> models.QuerySet[Patient]:
        return Patient.objects.filter(phone=self.phone) if self.phone else Patient.objects.none()


class ChatMessage(models.Model):
    """One message in a 1:1 WhatsApp conversation."""

    class Source(models.TextChoices):
        LIVE = "live", "Ao vivo"
        HISTORY = "history", "Histórico"

    class TranscriptStatus(models.TextChoices):
        NONE = "", "Sem transcrição"
        PENDING = "pending", "Transcrevendo"
        DONE = "done", "Transcrito"
        FAILED = "failed", "Falhou"

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="messages")
    external_id = models.CharField(max_length=128)
    from_me = models.BooleanField()
    type = models.CharField(max_length=64, blank=True, default="")
    text = models.TextField(blank=True, default="")
    transcript = models.TextField(blank=True, default="")
    transcript_status = models.CharField(max_length=16, choices=TranscriptStatus.choices, blank=True, default="")
    source = models.CharField(max_length=16, choices=Source.choices)
    is_reminder = models.BooleanField(default=False)
    timestamp = models.DateTimeField(db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["timestamp", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["conversation", "external_id", "from_me"], name="uniq_chatmessage_conv_ext_from_me"
            )
        ]
        indexes = [models.Index(fields=["conversation", "timestamp"], name="idx_chatmessage_conv_ts")]

    def __str__(self) -> str:
        return f"conv={self.conversation_id} ({'out' if self.from_me else 'in'}) {self.external_id}"


class ClinicSettings(models.Model):
    """Singleton clinic FAQ, scheduling rules and reply style profile editable by the Dentist."""

    clinic_faq = models.TextField(blank=True, default="")
    # Free text for the model only, e.g. "avaliações só de manhã". Not enforced in code.
    scheduling_rules = models.TextField(blank=True, default="", db_default="")
    style_profile = models.TextField(blank=True, default="")
    style_profile_edited_by_user = models.BooleanField(default=False)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "clinic settings"

    def __str__(self) -> str:
        return "ClinicSettings"

    def save(self, *args: Any, **kwargs: Any) -> None:
        self.pk = 1
        super().save(*args, **kwargs)

    @classmethod
    def load(cls) -> "ClinicSettings":
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj


class StyleExample(models.Model):
    """Patient-burst and Dentist-reply pair indexed with a pgvector embedding for style retrieval."""

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="style_examples")
    patient_burst = models.TextField()
    dentist_reply = models.TextField()
    source_message_id = models.CharField(max_length=128, blank=True, default="")
    timestamp = models.DateTimeField(db_index=True)
    embedding = VectorField(null=True, blank=True)
    active = models.BooleanField(default=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-timestamp", "-id"]
        constraints = [
            models.UniqueConstraint(
                fields=["conversation", "source_message_id"],
                condition=~models.Q(source_message_id=""),
                name="uniq_styleexample_conv_source_msg",
            )
        ]

    def __str__(self) -> str:
        return f"conv={self.conversation_id} {self.source_message_id or self.pk}"


class SuggestedReply(models.Model):
    """One AI draft attempt and its eventual outcome."""

    class Status(models.TextChoices):
        PENDING = "pending", "Pendente"
        READY = "ready", "Pronta"
        NEEDS_DENTIST = "needs_dentist", "Requer dentista"
        UNAVAILABLE = "unavailable", "Indisponível"
        SENT_AS_IS = "sent_as_is", "Enviada sem alterações"
        EDITED = "edited", "Editada"
        REGENERATED = "regenerated", "Gerada novamente"
        DISMISSED = "dismissed", "Descartada"
        REPLIED_ELSEWHERE = "replied_elsewhere", "Respondida por fora da sugestão"
        SUPERSEDED = "superseded", "Substituída"

    class ActionOutcome(models.TextChoices):
        ACCEPTED = "accepted", "Aceita"
        EDITED = "edited", "Editada"
        REMOVED = "removed", "Removida"
        BLOCKED = "blocked", "Bloqueada"

    conversation = models.ForeignKey(Conversation, on_delete=models.CASCADE, related_name="suggested_replies")
    trigger_message = models.ForeignKey(ChatMessage, on_delete=models.SET_NULL, null=True, blank=True)
    status = models.CharField(max_length=24, choices=Status.choices, default=Status.PENDING)
    draft_text = models.TextField(blank=True, default="")
    final_text = models.TextField(blank=True, default="")
    category = models.CharField(max_length=64, blank=True, default="")
    confidence = models.FloatField(null=True, blank=True)
    abstention_reason = models.TextField(blank=True, default="")
    steering_hint = models.TextField(blank=True, default="")
    edit_distance = models.FloatField(null=True, blank=True)
    model = models.CharField(max_length=255, blank=True, default="")
    latency_ms = models.PositiveIntegerField(null=True, blank=True)
    prompt_tokens = models.PositiveIntegerField(null=True, blank=True)
    completion_tokens = models.PositiveIntegerField(null=True, blank=True)
    # Scheduling action (#472): what the model proposed, what was sent, and how it ended.
    action_proposed = models.JSONField(null=True, blank=True)
    action_final = models.JSONField(null=True, blank=True)
    action_outcome = models.CharField(
        max_length=16, choices=ActionOutcome.choices, blank=True, default="", db_default=""
    )
    action_blocked_reason = models.TextField(blank=True, default="", db_default="")
    action_times_unverified = models.BooleanField(
        default=False, db_default=False, help_text="Offered times failed the slot check."
    )
    action_appointment = models.ForeignKey(
        Appointment, on_delete=models.SET_NULL, null=True, blank=True, related_name="suggested_replies"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    # Not a column: the inbox query loads the Appointment a move/cancel action is about.
    action_target: Appointment | None

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["conversation", "status"], name="idx_suggestedreply_conv_status")]

    def __str__(self) -> str:
        return f"conv={self.conversation_id} {self.status} ({self.pk})"


ACTIVE_SUGGESTION_STATUSES = (
    SuggestedReply.Status.PENDING,
    SuggestedReply.Status.READY,
    SuggestedReply.Status.NEEDS_DENTIST,
    SuggestedReply.Status.UNAVAILABLE,
)
