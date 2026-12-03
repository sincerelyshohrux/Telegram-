from app.models import Message, User
from app.schemas import MessageBrief, MessageOut, UserBrief, UserOut
from app.websocket.manager import manager


def user_out(user: User, *, include_phone: bool = False) -> UserOut:
    """Public profile; the phone number is only shown to its owner."""
    return UserOut(
        id=user.id,
        username=user.username,
        first_name=user.first_name,
        last_name=user.last_name or "",
        display_name=user.display_name,
        avatar_url=user.avatar_url,
        bio=user.bio or "",
        last_seen_at=user.last_seen_at,
        is_online=manager.is_online(user.id),
        phone=user.phone if include_phone else None,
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


def message_out(msg: Message) -> MessageOut:
    """Requires `sender` and `reply_to.sender` to be eagerly loaded."""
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
        created_at=msg.created_at,
        edited_at=msg.edited_at,
        deleted=msg.deleted,
    )
