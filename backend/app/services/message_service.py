from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import utcnow
from app.models import ChatMember, FileType, Message, Sticker, User
from app.schemas import MessageOut, MessagePage
from app.services.chat_service import member_ids, message_load_options
from app.services.serializers import message_out
from app.services.storage import StoredFile, get_storage
from app.websocket.manager import manager


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def load_message(db: AsyncSession, message_id: int) -> Message | None:
    res = await db.execute(
        select(Message).options(*message_load_options()).where(Message.id == message_id)
    )
    return res.scalar_one_or_none()


async def get_history(
    db: AsyncSession, chat_id: int, before_id: int | None, limit: int
) -> MessagePage:
    stmt = (
        select(Message)
        .options(*message_load_options())
        .where(Message.chat_id == chat_id, Message.deleted.is_(False))
    )
    if before_id is not None:
        stmt = stmt.where(Message.id < before_id)
    res = await db.execute(stmt.order_by(Message.id.desc()).limit(limit + 1))
    rows = list(res.scalars().all())
    has_more = len(rows) > limit
    rows = rows[:limit]
    rows.reverse()
    return MessagePage(
        items=[message_out(m) for m in rows],
        has_more=has_more,
        next_cursor=rows[0].id if rows and has_more else None,
    )


async def search_messages(db: AsyncSession, chat_id: int, query: str, limit: int) -> list[MessageOut]:
    pattern = f"%{_escape_like(query.strip())}%"
    res = await db.execute(
        select(Message)
        .options(*message_load_options())
        .where(
            Message.chat_id == chat_id,
            Message.deleted.is_(False),
            or_(
                Message.text.ilike(pattern, escape="\\"),
                Message.file_name.ilike(pattern, escape="\\"),
            ),
        )
        .order_by(Message.id.desc())
        .limit(limit)
    )
    return [message_out(m) for m in res.scalars().all()]


async def _validate_reply(db: AsyncSession, chat_id: int, reply_to_id: int | None) -> None:
    if reply_to_id is None:
        return
    target = await db.get(Message, reply_to_id)
    if target is None or target.chat_id != chat_id or target.deleted:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="The message you are replying to was not found"
        )


async def create_message(
    db: AsyncSession,
    *,
    chat_id: int,
    sender: User,
    membership: ChatMember,
    text: str,
    reply_to_id: int | None = None,
    stored: StoredFile | None = None,
    sticker: Sticker | None = None,
) -> MessageOut:
    await _validate_reply(db, chat_id, reply_to_id)
    msg = Message(chat_id=chat_id, sender_id=sender.id, text=text, reply_to_id=reply_to_id)
    if stored is not None:
        msg.file_url = stored.url
        msg.file_key = stored.key
        msg.file_name = stored.original_name
        msg.file_size = stored.size
        msg.file_type = FileType.IMAGE.value if stored.is_image else FileType.FILE.value
    if sticker is not None:
        msg.sticker_id = sticker.id
        msg.file_type = FileType.STICKER.value
        msg.file_url = sticker.url
        msg.file_name = sticker.emoji
    db.add(msg)
    await db.flush()
    # Your own message means you've read the chat up to here
    membership.last_read_message_id = msg.id
    await db.commit()

    loaded = await load_message(db, msg.id)
    assert loaded is not None
    out = message_out(loaded)
    await manager.send_to_users(await member_ids(db, chat_id), "message_new", {"message": out})
    return out


async def _get_own_message(db: AsyncSession, message_id: int, user: User) -> Message:
    msg = await load_message(db, message_id)
    if msg is None or msg.deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    # membership check: a user who left a chat cannot touch its messages any more
    res = await db.execute(
        select(ChatMember.id).where(ChatMember.chat_id == msg.chat_id, ChatMember.user_id == user.id)
    )
    if res.scalar_one_or_none() is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are not a member of this chat")
    if msg.sender_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="You can only change your own messages"
        )
    return msg


async def edit_message(db: AsyncSession, message_id: int, user: User, text: str) -> MessageOut:
    msg = await _get_own_message(db, message_id, user)
    if msg.file_type == FileType.STICKER:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Stickers can't be edited")
    if not text and not msg.file_url:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Message cannot be empty")
    if text == msg.text:
        return message_out(msg)
    msg.text = text
    msg.edited_at = utcnow()
    await db.commit()
    loaded = await load_message(db, message_id)
    assert loaded is not None
    out = message_out(loaded)
    await manager.send_to_users(await member_ids(db, msg.chat_id), "message_edited", {"message": out})
    return out


async def delete_message(db: AsyncSession, message_id: int, user: User) -> None:
    msg = await _get_own_message(db, message_id, user)
    chat_id = msg.chat_id
    file_key = msg.file_key
    msg.deleted = True
    msg.text = ""
    msg.file_url = None
    msg.file_key = None
    msg.file_name = None
    msg.file_size = None
    msg.file_type = None
    await db.commit()
    if file_key:
        await get_storage().delete(file_key)
    await manager.send_to_users(
        await member_ids(db, chat_id),
        "message_deleted",
        {"chat_id": chat_id, "message_id": message_id},
    )


async def unread_count(db: AsyncSession, chat_id: int, user_id: int, last_read: int | None) -> int:
    res = await db.execute(
        select(func.count(Message.id)).where(
            Message.chat_id == chat_id,
            Message.deleted.is_(False),
            Message.id > (last_read or 0),
            or_(Message.sender_id != user_id, Message.sender_id.is_(None)),
        )
    )
    return int(res.scalar_one())


async def mark_read(db: AsyncSession, membership: ChatMember, message_id: int) -> dict:
    res = await db.execute(
        select(func.max(Message.id)).where(
            and_(Message.chat_id == membership.chat_id, Message.id <= message_id)
        )
    )
    upto = res.scalar_one_or_none()
    if upto is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Message not found in this chat")
    if membership.last_read_message_id is None or upto > membership.last_read_message_id:
        membership.last_read_message_id = upto
        await db.commit()
        changed = True
    else:
        changed = False

    payload = {
        "chat_id": membership.chat_id,
        "user_id": membership.user_id,
        "last_read_message_id": membership.last_read_message_id,
        "unread_count": await unread_count(
            db, membership.chat_id, membership.user_id, membership.last_read_message_id
        ),
    }
    if changed:
        await manager.send_to_users(await member_ids(db, membership.chat_id), "messages_read", payload)
    return payload
