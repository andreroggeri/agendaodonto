from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock

import pytest
from celery.exceptions import OperationalError

from ai.client import AIDisabledError, AIError, AIPriority, AIUnavailableError
from config.celery import app as celery_app
from conversations import services, tasks
from conversations.ingest import MessageData, ingest_messages
from conversations.models import AUDIO_MESSAGE_TYPE, ChatMessage, Conversation, SuggestedReply
from conversations.services import send_reply
from conversations.suggestions import ReplyDraft
from core import messaging
from core.messaging import SendResult, SendStatus

pytestmark = pytest.mark.django_db
JID = "5511999999999@s.whatsapp.net"
BASE_TIME = datetime(2026, 12, 6, 12, tzinfo=UTC)
Status = SuggestedReply.Status
DRAFT = ReplyDraft("draft", "appointment", 0.9, "", "Olá! Sua consulta está confirmada.", "test-model", 15, 20, 18)


def incoming(
    external_id: str,
    offset: int = 0,
    *,
    from_me: bool = False,
    type: str = "conversation",
    text: str = "Oi, quero confirmar minha consulta.",
    source: str = ChatMessage.Source.LIVE,
    is_reminder: bool = False,
    remote_jid: str = JID,
) -> MessageData:
    return MessageData(
        external_id, from_me, type, text, BASE_TIME + timedelta(seconds=offset), source, is_reminder, remote_jid
    )


@pytest.fixture(autouse=True)
def queue(monkeypatch):
    result = MagicMock()
    monkeypatch.setattr(tasks.generate_suggested_reply, "apply_async", result)
    monkeypatch.setattr(tasks.index_dentist_reply, "delay", MagicMock())
    monkeypatch.setattr(tasks.transcribe_voice_note, "delay", MagicMock())
    return result


def test_live_burst_replaces_pending_and_never_runs_stale_jobs(monkeypatch, queue, django_capture_on_commit_callbacks):
    mock_draft = MagicMock(return_value=DRAFT)
    monkeypatch.setattr(tasks, "draft_suggestion", mock_draft)
    with django_capture_on_commit_callbacks(execute=True):
        ingest_messages([incoming("M1"), incoming("M2", 1), incoming("H", 2, source=ChatMessage.Source.HISTORY)])
    older = SuggestedReply.objects.get(trigger_message__external_id="M1")
    newer = SuggestedReply.objects.get(trigger_message__external_id="M2")
    assert (older.status, newer.status, SuggestedReply.objects.count()) == (Status.SUPERSEDED, Status.PENDING, 2)
    assert celery_app.amqp.router.route({}, tasks.generate_suggested_reply.name)["queue"].name == "ai"
    assert queue.call_args.kwargs == {"args": (newer.id, "low"), "countdown": 25, "retry": False}
    tasks.generate_suggested_reply(older.id, "low")
    mock_draft.assert_not_called()
    tasks.generate_suggested_reply(newer.id, "low")
    newer.refresh_from_db()
    assert (newer.status, newer.draft_text, newer.model) == (Status.READY, DRAFT.reply, DRAFT.model)
    mock_draft.assert_called_once_with(newer.conversation, priority=AIPriority.LOW, steering_hint="")


def test_history_ignored_and_no_suggestion_for_uncaptioned_or_muted(queue, django_capture_on_commit_callbacks):
    ingest_messages([incoming("H", source=ChatMessage.Source.HISTORY)])
    assert not SuggestedReply.objects.exists()
    ingest_messages([incoming("TEXT", 1)])
    suggestion = SuggestedReply.objects.get()
    muted = Conversation.objects.create(remote_jid="5511988888888@s.whatsapp.net", muted=True)
    with django_capture_on_commit_callbacks(execute=True):
        ingest_messages(
            [incoming("MEDIA", 2, type="imageMessage", text=""), incoming("MUTED", remote_jid=muted.remote_jid)]
        )
    suggestion.refresh_from_db()
    assert suggestion.status == Status.SUPERSEDED
    assert SuggestedReply.objects.count() == 1
    queue.assert_not_called()


def test_whatsapp_and_app_replies_clear_suggestions_but_reminders_do_not(monkeypatch):
    ingest_messages([incoming("M1"), incoming("REM", 1, from_me=True, is_reminder=True)])
    first = SuggestedReply.objects.get()
    assert first.status == Status.PENDING
    ingest_messages([incoming("PHONE", 2, from_me=True)])
    first.refresh_from_db()
    assert first.status == Status.REPLIED_ELSEWHERE

    ingest_messages([incoming("M2", 3)])
    second = SuggestedReply.objects.get(trigger_message__external_id="M2")
    monkeypatch.setattr(
        messaging, "send_message", MagicMock(return_value=SendResult(SendStatus.SENT, message_id="APP"))
    )
    monkeypatch.setattr(services.timezone, "now", lambda: BASE_TIME + timedelta(seconds=4))
    send_reply(second.conversation, "Sobre a confirmação de consulta, posso te ajudar.")
    second.refresh_from_db()
    assert second.status == Status.REPLIED_ELSEWHERE


def test_delayed_messages_do_not_change_inbox_state_or_suggestions():
    ingest_messages([incoming("NEW", 2)])
    suggestion = SuggestedReply.objects.get()
    conversation = suggestion.conversation
    ingest_messages([incoming("OLD_REPLY", 1, from_me=True)])
    conversation.refresh_from_db()
    suggestion.refresh_from_db()
    assert (conversation.awaiting_reply, suggestion.status) == (True, Status.PENDING)

    ingest_messages([incoming("REPLY", 4, from_me=True)])
    ingest_messages([incoming("OLD_QUESTION", 3)])
    conversation.refresh_from_db()
    suggestion.refresh_from_db()
    assert (conversation.awaiting_reply, suggestion.status) == (False, Status.REPLIED_ELSEWHERE)
    assert SuggestedReply.objects.count() == 1


def test_voice_transcription_debounces_only_the_latest_unanswered_note(queue, django_capture_on_commit_callbacks):
    ingest_messages(
        [incoming("A1", type=AUDIO_MESSAGE_TYPE, text=""), incoming("A2", 1, type=AUDIO_MESSAGE_TYPE, text="")]
    )
    assert not SuggestedReply.objects.exists()
    notes = list(ChatMessage.objects.all())
    conv_id = notes[0].conversation_id
    ChatMessage.objects.update(transcript="Oi, quero remarcar minha consulta.")
    with django_capture_on_commit_callbacks(execute=True):
        tasks.on_voice_note_transcribed(conv_id, notes[0].id)
        tasks.on_voice_note_transcribed(conv_id, notes[1].id)
        tasks.on_voice_note_transcribed(conv_id, notes[1].id)
    suggestion = SuggestedReply.objects.get()
    assert suggestion.trigger_message_id == notes[1].id
    queue.assert_called_once_with(args=(suggestion.id, "low"), countdown=25, retry=False)


def test_first_transcript_replaces_attempt_made_without_it(monkeypatch, queue, django_capture_on_commit_callbacks):
    ingest_messages([incoming("A1", type=AUDIO_MESSAGE_TYPE, text="")])
    note = ChatMessage.objects.get()
    manual = tasks.request_suggested_reply(note.conversation)
    monkeypatch.setattr(tasks, "draft_suggestion", MagicMock(return_value=DRAFT))
    tasks.generate_suggested_reply(manual.id, "high")
    manual.refresh_from_db()
    assert manual.status == Status.READY

    ChatMessage.objects.filter(pk=note.id).update(transcript="Oi, preciso remarcar.")
    with django_capture_on_commit_callbacks(execute=True):
        tasks.on_voice_note_transcribed(note.conversation_id, note.id)
        tasks.on_voice_note_transcribed(note.conversation_id, note.id)
    automatic = SuggestedReply.objects.get(trigger_message=note)
    manual.refresh_from_db()
    assert (manual.status, automatic.status) == (Status.SUPERSEDED, Status.PENDING)
    queue.assert_called_once_with(args=(automatic.id, "low"), countdown=25, retry=False)


def test_manual_regeneration_passes_hint_and_does_not_restore_dismissed_attempt(
    monkeypatch, queue, django_capture_on_commit_callbacks
):
    ingest_messages([incoming("M1")])
    first = SuggestedReply.objects.get()
    hint = "Diz que tenho sexta às 14h."
    with django_capture_on_commit_callbacks(execute=True):
        next_attempt = tasks.request_suggested_reply(first.conversation, steering_hint=hint)
    first.refresh_from_db()
    assert first.status == Status.REGENERATED
    queue.assert_called_once_with(args=(next_attempt.id, "high"), countdown=0, retry=False)

    def dismiss_while_drafting(conversation, *, priority, steering_hint):
        assert (conversation, priority, steering_hint) == (first.conversation, AIPriority.HIGH, hint)
        SuggestedReply.objects.filter(pk=next_attempt.id).update(status=Status.DISMISSED)
        return DRAFT

    monkeypatch.setattr(tasks, "draft_suggestion", dismiss_while_drafting)
    tasks.generate_suggested_reply(next_attempt.id, "high")
    next_attempt.refresh_from_db()
    assert (next_attempt.status, next_attempt.draft_text) == (Status.DISMISSED, "")


def test_worker_refuses_history_even_if_a_pending_row_is_created(monkeypatch):
    ingest_messages([incoming("H", source=ChatMessage.Source.HISTORY)])
    message = ChatMessage.objects.get()
    bad_attempt = SuggestedReply.objects.create(conversation=message.conversation, trigger_message=message)
    mock_draft = MagicMock()
    monkeypatch.setattr(tasks, "draft_suggestion", mock_draft)
    with pytest.raises(ValueError, match="live"):
        tasks.generate_suggested_reply(bad_attempt.id, "low")
    mock_draft.assert_not_called()


@pytest.mark.parametrize("exc", [AIDisabledError, AIUnavailableError, AIError])
def test_ai_errors_leave_suggestion_unavailable(monkeypatch, exc):
    ingest_messages([incoming("M1")])
    suggestion = SuggestedReply.objects.get()
    monkeypatch.setattr(tasks, "draft_suggestion", MagicMock(side_effect=exc("test")))
    # Dentist requests fail fast; automatic retries are covered in test_suggested_reply_ordering_and_close.
    tasks.generate_suggested_reply(suggestion.id, "high")
    suggestion.refresh_from_db()
    assert (suggestion.status, suggestion.draft_text) == (Status.UNAVAILABLE, "")


def test_enqueue_errors_leave_suggestion_unavailable(queue, django_capture_on_commit_callbacks):
    queue.side_effect = OperationalError("test")
    with django_capture_on_commit_callbacks(execute=True):
        ingest_messages([incoming("M1")])
    assert SuggestedReply.objects.get().status == Status.UNAVAILABLE
