"""Bootstrap the Dentist style corpus (StyleExample embeddings) and draft style_profile."""

from dataclasses import dataclass
from typing import TypedDict, Unpack

from django.core.management.base import BaseCommand, CommandError, CommandParser
from openai.types.chat import ChatCompletionMessageParam

from ai import client as ai_client
from ai.client import AIDisabledError, AIError, AIPriority, ModelSlot
from conversations import style_corpus
from conversations.models import ClinicSettings, Conversation, StyleExample

PROFILE_SAMPLE_LIMIT = 30
MAX_EXCERPT_CHARS = 600
PROFILE_SYSTEM_PROMPT = (
    "Você analisa exemplos reais de respostas de uma dentista no WhatsApp para redigir um guia "
    "curto (~200 palavras) de 'Estilo de resposta' em português do Brasil (PT-BR). "
    "Descreva tom, grau de formalidade, saudações e despedidas habituais, concisão e uso de "
    "pontuação/emojis. NUNCA cite nomes de pacientes, telefones, datas específicas, procedimentos "
    "individuais nem qualquer dado pessoal ou clínico."
)


class BootstrapOptions(TypedDict):
    skip_profile: bool
    force_profile: bool
    limit: int | None
    reindex: bool


@dataclass
class BootstrapStats:
    conversations: int = 0
    pairs_found: int = 0
    indexed: int = 0
    skipped: int = 0
    failed: int = 0


def _existing_source_ids(conv: Conversation, *, reindex: bool) -> set[str]:
    if reindex:
        return set()
    qs = StyleExample.objects.filter(conversation=conv).exclude(source_message_id="")
    return set(qs.values_list("source_message_id", flat=True))


def _index_pair(
    conv: Conversation, pair: style_corpus.StylePair, stats: BootstrapStats, existing_ids: set[str]
) -> None:
    try:
        example = style_corpus.index_style_pair(conv, pair, priority=AIPriority.LOW)
    except AIDisabledError:
        raise
    except AIError:
        stats.failed += 1
        return
    if example is None:
        stats.skipped += 1
        return
    stats.indexed += 1
    if pair.source_message_id:
        existing_ids.add(pair.source_message_id)


def _index_conversation(conv: Conversation, stats: BootstrapStats, *, reindex: bool, limit: int | None) -> bool:
    pairs = style_corpus.extract_exchanges(list(conv.messages.order_by("timestamp", "id")))
    stats.pairs_found += len(pairs)
    existing_ids = _existing_source_ids(conv, reindex=reindex)
    for pair in pairs:
        if pair.source_message_id and pair.source_message_id in existing_ids:
            stats.skipped += 1
            continue
        if limit is not None and stats.indexed >= limit:
            return True
        _index_pair(conv, pair, stats, existing_ids)
    return False


def _sample_examples(limit: int = PROFILE_SAMPLE_LIMIT) -> list[StyleExample]:
    qs = StyleExample.objects.filter(active=True, conversation__muted=False).order_by("-timestamp", "-id")
    selected: list[StyleExample] = []
    overflow: list[StyleExample] = []
    seen_convs: set[int] = set()
    for ex in qs[: limit * 4]:
        target = selected if ex.conversation_id not in seen_convs else overflow
        seen_convs.add(ex.conversation_id)
        target.append(ex)
    return (selected + overflow)[:limit]


def _build_profile_messages(examples: list[StyleExample]) -> list[ChatCompletionMessageParam]:
    blocks = [
        f"Exemplo {i}:\nPaciente: {ex.patient_burst[:MAX_EXCERPT_CHARS]}\nDentista: {ex.dentist_reply[:MAX_EXCERPT_CHARS]}"
        for i, ex in enumerate(examples, start=1)
    ]
    user_prompt = "Resuma o estilo de resposta da dentista com base nestes exemplos:\n\n" + "\n\n".join(blocks)
    return [{"role": "system", "content": PROFILE_SYSTEM_PROMPT}, {"role": "user", "content": user_prompt}]


def _generate_style_profile(*, force_profile: bool) -> str:
    settings_obj = ClinicSettings.load()
    if settings_obj.style_profile_edited_by_user and not force_profile:
        return "preserved"
    examples = _sample_examples()
    if not examples:
        return "no_examples"
    try:
        result = ai_client.chat_completion(
            slot=ModelSlot.REPLIES,
            messages=_build_profile_messages(examples),
            priority=AIPriority.LOW,
            temperature=0.3,
            max_tokens=500,
        )
    except AIDisabledError:
        raise
    except AIError:
        return "failed"
    if not (draft := result.content.strip()):
        return "failed"
    settings_obj.style_profile, settings_obj.style_profile_edited_by_user = draft, False
    settings_obj.save(update_fields=["style_profile", "style_profile_edited_by_user", "updated_at"])
    return "generated"


class Command(BaseCommand):
    help = "Index historical Dentist replies into StyleExample and draft ClinicSettings.style_profile."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--skip-profile", action="store_true", help="Index examples without drafting profile.")
        parser.add_argument("--force-profile", action="store_true", help="Overwrite human-edited style_profile.")
        parser.add_argument("--limit", type=int, default=None, metavar="N", help="Cap examples indexed.")
        parser.add_argument("--reindex", action="store_true", help="Re-embed already indexed StyleExample pairs.")

    def handle(self, *args: str, **options: Unpack[BootstrapOptions]) -> None:
        limit = options["limit"]
        if limit is not None and limit < 0:
            raise CommandError("--limit must be non-negative.")
        stats = BootstrapStats()
        try:
            for conv in Conversation.objects.filter(muted=False).order_by("id").iterator(chunk_size=100):
                stats.conversations += 1
                if _index_conversation(conv, stats, reindex=options["reindex"], limit=limit):
                    break
            skip = options["skip_profile"]
            profile_status = "skipped" if skip else _generate_style_profile(force_profile=options["force_profile"])
        except AIDisabledError as exc:
            raise CommandError(str(exc)) from None

        if profile_status == "preserved":
            self.stdout.write("Preserving human-edited style_profile (pass --force-profile to overwrite).")
        self.stdout.write(
            f"Style corpus bootstrap complete: conversations={stats.conversations} pairs_found={stats.pairs_found} "
            f"indexed={stats.indexed} skipped={stats.skipped} failed={stats.failed} profile_status={profile_status}"
        )
