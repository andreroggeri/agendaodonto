from typing import TYPE_CHECKING

from django.contrib import admin
from django.http import HttpRequest

from .models import ChatMessage, ClinicSettings, Conversation, StyleExample, SuggestedReply

if TYPE_CHECKING:
    ConversationAdminBase = admin.ModelAdmin[Conversation]
    ChatMessageAdminBase = admin.ModelAdmin[ChatMessage]
    ClinicSettingsAdminBase = admin.ModelAdmin[ClinicSettings]
    StyleExampleAdminBase = admin.ModelAdmin[StyleExample]
    SuggestedReplyAdminBase = admin.ModelAdmin[SuggestedReply]
else:
    ConversationAdminBase = ChatMessageAdminBase = ClinicSettingsAdminBase = StyleExampleAdminBase = admin.ModelAdmin
    SuggestedReplyAdminBase = admin.ModelAdmin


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


@admin.register(ClinicSettings)
class ClinicSettingsAdmin(ClinicSettingsAdminBase):
    list_display = ["id", "style_profile_edited_by_user", "updated_at"]
    readonly_fields = ["updated_at"]

    # save() always writes pk 1, so Add would overwrite the existing row.
    def has_add_permission(self, request: HttpRequest) -> bool:
        return not ClinicSettings.objects.exists() and super().has_add_permission(request)


@admin.register(StyleExample)
class StyleExampleAdmin(StyleExampleAdminBase):
    list_display = ["timestamp", "conversation", "active", "source_message_id"]
    list_filter = ["active"]
    raw_id_fields = ["conversation"]


@admin.register(SuggestedReply)
class SuggestedReplyAdmin(SuggestedReplyAdminBase):
    list_display = ["created_at", "conversation", "status", "category", "model"]
    list_filter = ["status", "category"]
    raw_id_fields = ["conversation", "trigger_message"]
    # Written by the Draft pipeline and the Dentist's decision, not by staff.
    readonly_fields = [
        "action_proposed",
        "action_final",
        "action_outcome",
        "action_blocked_reason",
        "action_times_unverified",
        "action_appointment",
    ]
