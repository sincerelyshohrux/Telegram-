import json

from app.models import Message, User
from app.schemas import MessageBrief, MessageOut, ReactionOut, UserBrief, UserOut
from app.schemas.user import PrivacySettings
from app.websocket.manager import manager


def user_out(user: User, *, include_phone: bool = False) -> UserOut:
    """Profile as others see it, honouring privacy settings.

    `include_phone=True` means the viewer is the user themself: everything is shown,
    including their privacy settings.
    """
    is_self = include_phone
    hide_last_seen = user.last_seen_privacy == "nobody" and not is_self
    show_phone = is_self or user.phone_privacy == "everybody"
    return UserOut(
        id=user.id,
        username=user.username,
        first_name=user.first_name,
        last_name=user.last_name or "",
        display_name=user.display_name,
        avatar_url=user.avatar_url,
        bio=user.bio or "",
        last_seen_at=None if hide_last_seen else user.last_seen_at,
        is_online=False if hide_last_seen else manager.is_online(user.id),
        phone=user.phone if show_phone else None,
        privacy=PrivacySettings(last_seen=user.last_seen_privacy, phone=user.phone_privacy) if is_self else None,
        birthday=user.birthday,
        name_color=user.name_color,
        is_bot=user.is_bot,
    )


def user_brief(user: User | None) -> UserBrief | None:
    if user is None:
        return None
    return UserBrief.model_validate(user)


def message_brief(msg: Message | None) -> MessageBrief | None:
    if msg is None:
        return None
    if msg.deleted:
        return MessageBrief(
            id=msg.id, sender_id=msg.sender_id, sender_name=None, text="", deleted=True
        )
    return MessageBrief(
        id=msg.id,
        sender_id=msg.sender_id,
        sender_name=msg.sender.display_name if msg.sender else "Deleted account",
        text=msg.text[:200],
        file_type=msg.file_type,
        file_name=msg.file_name,
        deleted=False,
    )


def reactions_out(msg: Message) -> list[ReactionOut]:
    grouped: dict[str, list[int]] = {}
    for r in msg.reactions:  # ordered by id = first reaction first
        grouped.setdefault(r.emoji, []).append(r.user_id)
    return [ReactionOut(emoji=e, count=len(ids), user_ids=ids) for e, ids in grouped.items()]


def message_out(msg: Message) -> MessageOut:
    """Requires `sender`, `reactions` and `reply_to.sender` to be eagerly loaded."""
    return MessageOut(
        id=msg.id,
        chat_id=msg.chat_id,
        sender_id=msg.sender_id,
        sender=user_brief(msg.sender),
        text="" if msg.deleted else msg.text,
        reply_to_id=msg.reply_to_id,
        reply_to=message_brief(msg.reply_to),
        file_url=None if msg.deleted else msg.file_url,
        file_type=None if msg.deleted else msg.file_type,
        file_name=None if msg.deleted else msg.file_name,
        file_size=None if msg.deleted else msg.file_size,
        sticker_id=None if msg.deleted else msg.sticker_id,
        duration=None if msg.deleted else msg.duration,
        forward_from_user_id=msg.forward_from_user_id,
        forward_from_name=msg.forward_from_name,
        silent=bool(msg.silent),
        topic_id=msg.topic_id,
        thread_root_id=msg.thread_root_id,
        reactions=[] if msg.deleted else reactions_out(msg),
        reply_markup=None if msg.deleted or not msg.reply_markup else json.loads(msg.reply_markup),
        album_id=None if msg.deleted else msg.album_id,
        expires_at=msg.expires_at,
        location=None if msg.deleted or not msg.location else json.loads(msg.location),
        contact=None if msg.deleted or not msg.contact else json.loads(msg.contact),
        service=msg.service,
        encrypted=None if msg.deleted else msg.encrypted,
        created_at=msg.created_at,
        edited_at=msg.edited_at,
        deleted=msg.deleted,
    )
