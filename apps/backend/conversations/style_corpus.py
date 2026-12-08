"""Style corpus grouping, live indexing, and pgvector semantic retrieval for Dentist replies."""

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from django.db.models import Q, QuerySet
from pgvector.django import CosineDistance

from ai.client import AIDisabledError, AIPriority, create_embedding

from .models import ChatMessage, Conversation, StyleExample

MAX_EXCHANGE_GAP = timedelta(hours=24)
DEFAULT_RETRIEVAL_LIMIT = 6
_SCAN_LIMIT = 200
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
    d_first: ChatMessage | None = None
    d_msg: ChatMessage | None = None

    def flush(self) -> None:
        if self.p_lines and self.d_lines and self.d_first is not None and self.d_msg is not None:
            p_text, d_text = "\n".join(self.p_lines), "\n".join(self.d_lines)
            self.pairs.append(StylePair(p_text, d_text, self.d_first.external_id, self.d_msg.timestamp))
        self.p_lines.clear()
        self.d_lines.clear()
        self.p_ts, self.d_first, self.d_msg = None, None, None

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
        self.d_first = self.d_first or msg
        self.d_msg = msg


def extract_exchanges(messages: Sequence[ChatMessage]) -> list[StylePair]:
    """Group chronological messages from one conversation into (patient_burst, dentist_reply) pairs.

    An exchange is identified by its first Dentist reply, so live indexing and this extraction agree.
    """
    builder = _ExchangeBuilder()
    for msg in sorted(messages, key=lambda m: (m.timestamp, m.id or 0)):
        content = message_content(msg)
        if not content or is_automated_reminder(msg):
            continue
        builder.add_dentist(content, msg) if msg.from_me else builder.add_patient(content, msg.timestamp)
    builder.flush()
    return builder.pairs


def _usable(msg: ChatMessage) -> bool:
    return bool(message_content(msg)) and not is_automated_reminder(msg)


def _earlier_part(reply_msg: ChatMessage, before: QuerySet[ChatMessage]) -> tuple[list[str], list[ChatMessage]]:
    """Walk back from ``reply_msg``: earlier consecutive Dentist replies, then the Patient burst."""
    p_lines: list[str] = []
    replies: list[ChatMessage] = []
    prev_ts = reply_msg.timestamp
    for msg in filter(_usable, before[:_SCAN_LIMIT]):
        if prev_ts - msg.timestamp > MAX_EXCHANGE_GAP or (msg.from_me and p_lines):
            break
        if msg.from_me:
            replies.append(msg)
        else:
            p_lines.append(message_content(msg))
        prev_ts = msg.timestamp
    return p_lines[::-1], replies[::-1]


def _later_replies(reply_msg: ChatMessage, after: QuerySet[ChatMessage]) -> list[ChatMessage]:
    """Walk forward from ``reply_msg``: Dentist replies sent before the Patient writes again."""
    replies: list[ChatMessage] = []
    prev_ts = reply_msg.timestamp
    for msg in filter(_usable, after[:_SCAN_LIMIT]):
        if not msg.from_me or msg.timestamp - prev_ts > MAX_EXCHANGE_GAP:
            break
        replies.append(msg)
        prev_ts = msg.timestamp
    return replies


def latest_exchange_for_reply(reply_msg: ChatMessage) -> StylePair | None:
    """Build the exchange ``reply_msg`` belongs to: the preceding Patient burst and every consecutive
    Dentist reply around it. Keyed by the first Dentist reply, so each new reply updates one record.
    """
    if not reply_msg.from_me or not _usable(reply_msg):
        return None
    same_conv = ChatMessage.objects.filter(conversation_id=reply_msg.conversation_id).exclude(pk=reply_msg.pk)
    ts, pk = reply_msg.timestamp, reply_msg.id
    before = same_conv.filter(Q(timestamp__lt=ts) | Q(timestamp=ts, id__lt=pk)).order_by("-timestamp", "-id")
    after = same_conv.filter(Q(timestamp__gt=ts) | Q(timestamp=ts, id__gt=pk)).order_by("timestamp", "id")
    p_lines, earlier = _earlier_part(reply_msg, before)
    if not p_lines:
        return None
    replies = [*earlier, reply_msg, *_later_replies(reply_msg, after)]
    d_text = "\n".join(message_content(m) for m in replies)
    return StylePair("\n".join(p_lines), d_text, replies[0].external_id, replies[-1].timestamp)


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
        key = {"conversation": conversation, "source_message_id": pair.source_message_id}
        # Conditional write: an older snapshot (e.g. a bootstrap that read the chat before a later
        # Dentist reply arrived) must never replace a newer exchange stored by live indexing.
        if StyleExample.objects.filter(**key, timestamp__lte=pair.timestamp).update(**defaults):
            return StyleExample.objects.get(**key)
        example, created = StyleExample.objects.get_or_create(**key, defaults=defaults)
        return example if created else None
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
