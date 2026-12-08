from typing import TYPE_CHECKING

from django.contrib import admin

from .models import ChatMessage, Conversation

if TYPE_CHECKING:
    ConversationAdminBase = admin.ModelAdmin[Conversation]
    ChatMessageAdminBase = admin.ModelAdmin[ChatMessage]
else:
    ConversationAdminBase = ChatMessageAdminBase = admin.ModelAdmin


@admin.register(Conversation)
class ConversationAdmin(ConversationAdminBase):
    list_display = ["remote_jid", "phone", "push_name", "muted", "awaiting_reply", "last_message_at"]
    list_filter = ["muted", "awaiting_reply"]
    search_fields = ["remote_jid", "phone", "push_name"]


@admin.register(ChatMessage)
class ChatMessageAdmin(ChatMessageAdminBase):
    list_display = ["timestamp", "conversation", "from_me", "source", "is_reminder", "type"]
    list_filter = ["from_me", "source", "is_reminder"]
    raw_id_fields = ["conversation"]
