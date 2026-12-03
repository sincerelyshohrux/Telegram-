"""Admin rights in groups and channels, like Telegram's.

The creator is the owner and has every right. Other admins have the rights listed on
their membership; admins made before rights existed (NULL) keep every right.
"""

import json

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Chat, ChatMember, ChatType, MemberRole

RIGHTS: tuple[str, ...] = (
    "change_info",      # title, photo, description, settings
    "post_messages",    # channels: publish posts
    "edit_messages",    # channels: edit other admins' posts
    "delete_messages",  # delete anyone's messages
    "ban_users",        # remove members (Removed users)
    "invite_users",     # add members, invite links
    "pin_messages",
    "manage_calls",     # start and end group calls
    "add_admins",       # promote / demote admins
)
CHANNEL_ONLY = {"post_messages", "edit_messages"}
DEFAULT_ADMIN_RIGHTS = [r for r in RIGHTS if r != "add_admins"]

LABELS = {
    "change_info": "change channel/group info",
    "post_messages": "post messages",
    "edit_messages": "edit messages of others",
    "delete_messages": "delete messages",
    "ban_users": "ban users",
    "invite_users": "add members",
    "pin_messages": "pin messages",
    "manage_calls": "manage video chats",
    "add_admins": "add new admins",
}


def applicable(chat: Chat) -> list[str]:
    return [r for r in RIGHTS if chat.type == ChatType.CHANNEL or r not in CHANNEL_ONLY]


def is_owner(chat: Chat, m: ChatMember | None) -> bool:
    return m is not None and chat.created_by_id is not None and m.user_id == chat.created_by_id


def rights_of(chat: Chat, m: ChatMember | None) -> list[str]:
    if m is None or m.role != MemberRole.ADMIN:
        return []
    if is_owner(chat, m) or m.admin_rights is None:
        return applicable(chat)
    try:
        stored = set(json.loads(m.admin_rights))
    except ValueError:
        stored = set()
    return [r for r in applicable(chat) if r in stored]


def has_right(chat: Chat, m: ChatMember | None, right: str) -> bool:
    return right in rights_of(chat, m)


def clean_rights(chat: Chat, rights: list[str] | None) -> list[str]:
    if rights is None:
        return [r for r in DEFAULT_ADMIN_RIGHTS if r in applicable(chat)]
    unknown = [r for r in rights if r not in RIGHTS]
    if unknown:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown rights: {unknown}")
    return [r for r in applicable(chat) if r in rights]


async def require_right(db: AsyncSession, chat_id: int, user_id: int, right: str) -> tuple[Chat, ChatMember]:
    from app.services.chat_service import require_group_admin

    chat, membership = await require_group_admin(db, chat_id, user_id)
    if not has_right(chat, membership, right):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                            detail=f"You don't have the right to {LABELS[right]}")
    return chat, membership
