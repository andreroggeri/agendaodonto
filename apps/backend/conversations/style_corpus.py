"""Style corpus grouping, live indexing, and pgvector semantic retrieval for Dentist replies."""

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from django.db.models import Q
from pgvector.django import CosineDistance

from ai.client import AIDisabledError, AIPriority, create_embedding

from .models import ChatMessage, Conversation, StyleExample

MAX_EXCHANGE_GAP = timedelta(hours=24)
DEFAULT_RETRIEVAL_LIMIT = 6
REMINDER_MARKERS = ("lembrete", "passando para lembrar", "confirmação de consulta", "confirmacao de consulta")


@dataclass(frozen=True)
class StylePair:
    patient_burst: str
    dentist_reply: str
    source_message_id: str
    timestamp: datetime


def message_content(msg: ChatMessage) -> str:
    return (msg.text or msg.transcript or "").strip()


def is_automated_reminder(msg: ChatMessage) -> bool:
    if msg.is_reminder:
        return True
    if not msg.from_me:
        return False
    lowered = message_content(msg).casefold()
    return any(marker in lowered for marker in REMINDER_MARKERS)


@dataclass
class _ExchangeBuilder:
    pairs: list[StylePair] = field(default_factory=list)
    p_lines: list[str] = field(default_factory=list)
    d_lines: list[str] = field(default_factory=list)
    p_ts: datetime | None = None
    d_msg: ChatMessage | None = None

    def flush(self) -> None:
        if self.p_lines and self.d_lines and self.d_msg is not None:
            p_text, d_text = "\n".join(self.p_lines), "\n".join(self.d_lines)
            self.pairs.append(StylePair(p_text, d_text, self.d_msg.external_id, self.d_msg.timestamp))
        self.p_lines.clear()
        self.d_lines.clear()
        self.p_ts, self.d_msg = None, None

    def add_patient(self, text: str, ts: datetime) -> None:
        if self.d_lines or (self.p_ts and ts - self.p_ts > MAX_EXCHANGE_GAP):
            self.flush()
        self.p_lines.append(text)
        self.p_ts = ts

    def add_dentist(self, text: str, msg: ChatMessage) -> None:
        if not self.p_lines:
            return
        anchor = self.d_msg.timestamp if self.d_msg is not None else self.p_ts
        if anchor and msg.timestamp - anchor > MAX_EXCHANGE_GAP:
            self.flush()
            return
        self.d_lines.append(text)
        self.d_msg = msg


def extract_exchanges(messages: Sequence[ChatMessage]) -> list[StylePair]:
    """Group chronological messages from one conversation into (patient_burst, dentist_reply) pairs."""
    builder = _ExchangeBuilder()
    for msg in sorted(messages, key=lambda m: (m.timestamp, m.id or 0)):
        content = message_content(msg)
        if not content or is_automated_reminder(msg):
            continue
        builder.add_dentist(content, msg) if msg.from_me else builder.add_patient(content, msg.timestamp)
    builder.flush()
    return builder.pairs


def latest_exchange_for_reply(reply_msg: ChatMessage) -> StylePair | None:
    """Find the contiguous preceding Patient burst (within 24h) paired with ``reply_msg``."""
    reply_text = message_content(reply_msg)
    if not reply_msg.from_me or not reply_text or is_automated_reminder(reply_msg):
        return None
    before = Q(timestamp__lt=reply_msg.timestamp) | Q(timestamp=reply_msg.timestamp, id__lt=reply_msg.id)
    cutoff = reply_msg.timestamp - MAX_EXCHANGE_GAP
    qs = ChatMessage.objects.filter(conversation_id=reply_msg.conversation_id, timestamp__gte=cutoff).filter(before)
    p_lines: list[str] = []
    for msg in qs.order_by("-timestamp", "-id"):
        content = message_content(msg)
        if not content or is_automated_reminder(msg):
            continue
        if msg.from_me:
            break
        p_lines.append(content)
    if not p_lines:
        return None
    return StylePair("\n".join(reversed(p_lines)), reply_text, reply_msg.external_id, reply_msg.timestamp)


def index_style_pair(
    conversation: Conversation, pair: StylePair, *, priority: AIPriority = AIPriority.LOW
) -> StyleExample | None:
    """Embed ``pair.patient_burst`` and upsert a ``StyleExample`` idempotently."""
    p_burst, d_reply = pair.patient_burst.strip(), pair.dentist_reply.strip()
    if conversation.muted or not p_burst or not d_reply:
        return None
    vec = create_embedding(p_burst, priority=priority).embedding
    defaults = {"patient_burst": p_burst, "dentist_reply": d_reply, "timestamp": pair.timestamp, "embedding": vec}
    if pair.source_message_id:
        example, _ = StyleExample.objects.update_or_create(
            conversation=conversation, source_message_id=pair.source_message_id, defaults=defaults
        )
        return example
    return StyleExample.objects.create(conversation=conversation, source_message_id="", **defaults)


def retrieve_similar_examples(
    patient_burst: str, *, limit: int = DEFAULT_RETRIEVAL_LIMIT, priority: AIPriority = AIPriority.LOW
) -> list[StyleExample]:
    """Return top-k active, unmuted ``StyleExample`` rows ordered by cosine similarity."""
    query = patient_burst.strip()
    if not query or limit <= 0:
        return []
    try:
        query_vec = create_embedding(query, priority=priority).embedding
    except AIDisabledError:
        return []
    qs = StyleExample.objects.filter(active=True, conversation__muted=False, embedding__isnull=False)
    return list(qs.order_by(CosineDistance("embedding", query_vec), "-timestamp", "-id")[:limit])
