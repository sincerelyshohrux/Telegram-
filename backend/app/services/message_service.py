import bisect
import json
import secrets
from datetime import timedelta

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import utcnow
from app.models import (
    Chat,
    ChatMember,
    ChatType,
    FileType,
    ForumTopic,
    MemberRole,
    Message,
    MessageReaction,
    Poll,
    Sticker,
    User,
)
from app.schemas import MessageOut, MessagePage
from app.services.chat_service import member_ids, message_load_options
from app.services.polls import attach_polls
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
    db: AsyncSession,
    chat_id: int,
    before_id: int | None,
    limit: int,
    viewer_id: int | None = None,
    topic_id: int | None = None,
    thread_root_id: int | None = None,
) -> MessagePage:
    stmt = (
        select(Message)
        .options(*message_load_options())
        .where(Message.chat_id == chat_id, Message.deleted.is_(False))
    )
    if thread_root_id is not None:
        stmt = stmt.where(Message.thread_root_id == thread_root_id)
    else:
        stmt = stmt.where(Message.thread_root_id.is_(None))
        if topic_id is not None:
            stmt = stmt.where(Message.topic_id == topic_id if topic_id else Message.topic_id.is_(None))
    if before_id is not None:
        stmt = stmt.where(Message.id < before_id)
    res = await db.execute(stmt.order_by(Message.id.desc()).limit(limit + 1))
    rows = list(res.scalars().all())
    has_more = len(rows) > limit
    rows = rows[:limit]
    rows.reverse()
    items = [message_out(m) for m in rows]
    await attach_views(db, chat_id, items)
    await attach_polls(db, items, viewer_id)
    await attach_comment_counts(db, chat_id, items)
    return MessagePage(
        items=items,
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


async def _validate_thread(
    db: AsyncSession, chat_id: int, membership: ChatMember, topic_id: int | None, thread_root_id: int | None
) -> tuple[int | None, int | None]:
    chat = await db.get(Chat, chat_id)
    if thread_root_id is not None:
        root = await db.get(Message, thread_root_id)
        if (
            chat is None or chat.type != ChatType.CHANNEL or not chat.comments
            or root is None or root.chat_id != chat_id or root.deleted or root.thread_root_id is not None
        ):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You can't comment here")
        return None, thread_root_id
    if topic_id:
        topic = await db.get(ForumTopic, topic_id)
        if chat is None or not chat.forum or topic is None or topic.chat_id != chat_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Topic not found")
        if topic.closed and membership.role != MemberRole.ADMIN:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This topic is closed")
        return topic_id, None
    return None, None


async def _validate_reply(db: AsyncSession, chat_id: int, reply_to_id: int | None) -> None:
    if reply_to_id is None:
        return
    target = await db.get(Message, reply_to_id)
    if target is None or target.chat_id != chat_id or target.deleted:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="The message you are replying to was not found"
        )


async def attach_views(db: AsyncSession, chat_id: int, items: list[MessageOut]) -> None:
    """Channel posts: views = subscribers who have read up to the post."""
    chat = await db.get(Chat, chat_id)
    if chat is None or chat.type != ChatType.CHANNEL or not items:
        return
    res = await db.execute(select(ChatMember.last_read_message_id).where(ChatMember.chat_id == chat_id))
    positions = sorted(p or 0 for p in res.scalars().all())

    for it in items:
        it.views = max(1, len(positions) - bisect.bisect_left(positions, it.id))


async def attach_comment_counts(db: AsyncSession, chat_id: int, items: list[MessageOut]) -> None:
    chat = await db.get(Chat, chat_id)
    if chat is None or chat.type != ChatType.CHANNEL or not chat.comments:
        return
    roots = [m.id for m in items if m.thread_root_id is None]
    if not roots:
        return
    res = await db.execute(
        select(Message.thread_root_id, func.count(Message.id))
        .where(Message.thread_root_id.in_(roots), Message.deleted.is_(False))
        .group_by(Message.thread_root_id)
    )
    counts = dict(res.all())
    for m in items:
        if m.thread_root_id is None:
            m.comments_count = counts.get(m.id, 0)


async def ensure_can_post(
    db: AsyncSession, chat_id: int, membership: ChatMember, *, commenting: bool = False
) -> None:
    chat = await db.get(Chat, chat_id)
    if chat is not None and chat.type == ChatType.CHANNEL and not (commenting and chat.comments):
        from app.services.rights import has_right

        if not has_right(chat, membership, "post_messages"):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only channel admins can post")
    if chat is not None and chat.type == ChatType.SECRET and chat.secret_state != "active":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This secret chat isn't active")
    if chat is not None and chat.type in (ChatType.PRIVATE, ChatType.SECRET):
        from app.services.blocks import block_state

        res = await db.execute(
            select(ChatMember.user_id).where(ChatMember.chat_id == chat_id, ChatMember.user_id != membership.user_id)
        )
        peer = res.scalar_one_or_none()
        if peer is None and chat.private_key != f"{membership.user_id}:{membership.user_id}" and chat.type == ChatType.PRIVATE:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This account was deleted")
        if peer is not None:
            i_blocked, they_blocked = await block_state(db, membership.user_id, peer)
            if i_blocked:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Unblock this user to send messages")
            if they_blocked:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can't send messages to this user")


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
    voice_duration: int | None = None,
    video_note: bool = False,
    silent: bool = False,
    file_type: str | None = None,
    poll: Poll | None = None,
    topic_id: int | None = None,
    thread_root_id: int | None = None,
    reply_markup: str | None = None,
    album_id: str | None = None,
    location: str | None = None,
    contact: str | None = None,
    service: str | None = None,
    file_type_override: str | None = None,
    encrypted: str | None = None,
) -> MessageOut:
    if service is None:
        await ensure_can_post(db, chat_id, membership, commenting=thread_root_id is not None)
    topic_id, thread_root_id = await _validate_thread(db, chat_id, membership, topic_id, thread_root_id)
    await _validate_reply(db, chat_id, reply_to_id)
    msg = Message(
        chat_id=chat_id, sender_id=sender.id, text=text, reply_to_id=reply_to_id, silent=silent,
        topic_id=topic_id, thread_root_id=thread_root_id, reply_markup=reply_markup,
        album_id=album_id, location=location, contact=contact, service=service, encrypted=encrypted,
    )
    chat_row = await db.get(Chat, chat_id)
    if chat_row is not None and chat_row.ttl_seconds and service is None:
        msg.expires_at = utcnow() + timedelta(seconds=chat_row.ttl_seconds)
    if file_type:
        msg.file_type = file_type
    if stored is not None:
        msg.file_url = stored.url
        msg.file_key = stored.key
        msg.file_name = stored.original_name
        msg.file_size = stored.size
        msg.file_type = stored.kind
        if video_note and stored.kind == "video":
            msg.file_type = FileType.VIDEO_NOTE.value
            msg.duration = max(0, min(voice_duration or 0, 60))
        elif voice_duration is not None and stored.kind in ("audio", "video"):
            msg.file_type = FileType.VOICE.value
            msg.duration = max(0, min(voice_duration, 60 * 60))
    if sticker is not None:
        msg.sticker_id = sticker.id
        msg.file_type = FileType.STICKER.value
        msg.file_url = sticker.url
        msg.file_name = sticker.emoji
    if file_type_override:
        msg.file_type = file_type_override
    db.add(msg)
    await db.flush()
    if poll is not None:
        poll.message_id = msg.id
        db.add(poll)
    # Your own message means you've read the chat up to here
    membership.last_read_message_id = msg.id
    # Sending clears your draft in this chat (on every device)
    draft_cleared = membership.draft_text is not None and service is None and thread_root_id is None
    if draft_cleared:
        membership.draft_text = None
        membership.draft_updated_at = utcnow()
    # A new message brings the chat back from the others' Archive (like Telegram for unmuted chats)
    await db.execute(
        update(ChatMember)
        .where(
            ChatMember.chat_id == chat_id,
            ChatMember.user_id != sender.id,
            ChatMember.archived.is_(True),
            or_(ChatMember.muted_until.is_(None), ChatMember.muted_until < utcnow()),  # muted chats stay archived
        )
        .values(archived=False)
    )
    await db.commit()

    loaded = await load_message(db, msg.id)
    assert loaded is not None
    out = message_out(loaded)
    await attach_views(db, chat_id, [out])
    if poll is not None:
        await attach_polls(db, [out], None)
    await attach_comment_counts(db, chat_id, [out])
    recipients = await member_ids(db, chat_id)
    await manager.send_to_users(recipients, "message_new", {"message": out})
    if draft_cleared:
        await manager.send_to_user(sender.id, "draft_updated", {"chat_id": chat_id, "draft": None})
    from app.services import bots, push

    if service is None:
        push.notify_message(out, sender, recipients)

    await bots.dispatch_message(db, out, sender)
    return out


async def _get_own_message(db: AsyncSession, message_id: int, user: User, admin_right: str | None = None) -> Message:
    """The user's own message, or (with admin_right) anyone's in a group/channel where they hold that right."""
    msg = await load_message(db, message_id)
    if msg is None or msg.deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    # membership check: a user who left a chat cannot touch its messages any more
    res = await db.execute(
        select(ChatMember).where(ChatMember.chat_id == msg.chat_id, ChatMember.user_id == user.id)
    )
    membership = res.scalar_one_or_none()
    if membership is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are not a member of this chat")
    if msg.sender_id != user.id and admin_right:
        from app.services.rights import has_right

        chat = await db.get(Chat, msg.chat_id)
        if chat is not None and chat.type in (ChatType.GROUP, ChatType.CHANNEL) and has_right(chat, membership, admin_right):
            return msg
    if msg.sender_id != user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="You can only change your own messages"
        )
    return msg


async def edit_message(db: AsyncSession, message_id: int, user: User, text: str) -> MessageOut:
    msg = await _get_own_message(db, message_id, user, admin_right="edit_messages")
    if msg.encrypted:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Secret chat messages can't be edited")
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


async def delete_messages(db: AsyncSession, chat_id: int, ids: list[int], user: User) -> list[int]:
    """Delete several messages; returns the ids that were deleted (others are skipped)."""
    res = await db.execute(select(Message.id).where(Message.chat_id == chat_id, Message.id.in_(ids)))
    deleted = []
    for mid in sorted(res.scalars().all()):
        try:
            await delete_message(db, mid, user)
            deleted.append(mid)
        except HTTPException:
            await db.rollback()
    return deleted


async def delete_message(db: AsyncSession, message_id: int, user: User) -> None:
    msg = await _get_own_message(db, message_id, user, admin_right="delete_messages")
    await erase_message(db, msg)


async def erase_message(db: AsyncSession, msg: Message) -> None:
    """Delete a message for everyone (no permission checks: callers do those)."""
    from app.models import SavedGif

    chat_id, message_id = msg.chat_id, msg.id
    file_key = msg.file_key
    if file_key:
        # Forwarded copies and saved GIFs share the file: only delete it with its last user
        shared = await db.execute(
            select(func.count(Message.id)).where(Message.file_key == file_key, Message.id != msg.id)
        )
        saved = await db.execute(select(func.count(SavedGif.id)).where(SavedGif.file_key == file_key))
        if shared.scalar_one() > 0 or saved.scalar_one() > 0:
            file_key = None
    msg.deleted = True
    msg.text = ""
    msg.file_url = None
    msg.file_key = None
    msg.file_name = None
    msg.file_size = None
    msg.file_type = None
    msg.location = None
    msg.contact = None
    msg.reply_markup = None
    await db.commit()
    if file_key:
        await get_storage().delete(file_key)
    await manager.send_to_users(
        await member_ids(db, chat_id),
        "message_deleted",
        {"chat_id": chat_id, "message_id": message_id},
    )


async def delete_expired(db: AsyncSession, limit: int = 200) -> int:
    """Auto-delete timer: remove messages whose time is up."""
    res = await db.execute(
        select(Message).where(Message.expires_at.is_not(None), Message.expires_at <= utcnow(), Message.deleted.is_(False))
        .order_by(Message.expires_at).limit(limit)
    )
    msgs = res.scalars().all()
    for m in msgs:
        await erase_message(db, m)
    return len(msgs)


async def set_reaction(db: AsyncSession, message_id: int, user: User, emoji: str | None) -> MessageOut:
    msg = await load_message(db, message_id)
    if msg is None or msg.deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    res = await db.execute(
        select(ChatMember.id).where(ChatMember.chat_id == msg.chat_id, ChatMember.user_id == user.id)
    )
    if res.scalar_one_or_none() is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are not a member of this chat")
    existing = next((r for r in msg.reactions if r.user_id == user.id), None)
    if emoji is not None and not (existing and existing.emoji == emoji):
        chat = await db.get(Chat, msg.chat_id)
        if chat is not None and chat.reactions is not None and emoji not in json.loads(chat.reactions):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This reaction isn't allowed in this chat")
    if emoji is None or (existing and existing.emoji == emoji):
        if existing:
            msg.reactions.remove(existing)
    elif existing:
        existing.emoji = emoji
    else:
        msg.reactions.append(MessageReaction(user_id=user.id, emoji=emoji))
    await db.commit()
    loaded = await load_message(db, message_id)
    assert loaded is not None
    out = message_out(loaded)
    await manager.send_to_users(
        await member_ids(db, msg.chat_id),
        "message_reactions",
        {"chat_id": msg.chat_id, "message_id": msg.id, "reactions": out.reactions},
    )
    return out


async def forward_messages(
    db: AsyncSession, user: User, message_ids: list[int], target: ChatMember
) -> list[MessageOut]:
    res = await db.execute(
        select(Message)
        .options(selectinload(Message.sender))
        .where(Message.id.in_(set(message_ids)), Message.deleted.is_(False))
        .order_by(Message.id)
    )
    await ensure_can_post(db, target.chat_id, target)
    originals = list(res.scalars().all())
    if not originals:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nothing to forward")
    if any(m.encrypted for m in originals) or (await db.get(Chat, target.chat_id)).type == ChatType.SECRET:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Secret chat messages can't be forwarded")
    # You can only forward from chats you are in
    source_chats = {m.chat_id for m in originals}
    mem = await db.execute(
        select(ChatMember.chat_id).where(ChatMember.user_id == user.id, ChatMember.chat_id.in_(source_chats))
    )
    if set(mem.scalars().all()) != source_chats:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are not a member of this chat")

    copies: list[Message] = []
    # Albums stay albums (a new id per forwarded album)
    album_map = {a: secrets.token_hex(8) for a in {m.album_id for m in originals if m.album_id}}
    for m in originals:
        author_id = m.forward_from_user_id or m.sender_id
        author_name = m.forward_from_name or (m.sender.display_name if m.sender else "Deleted account")
        copy = Message(
            chat_id=target.chat_id,
            sender_id=user.id,
            text=f"📊 {m.text}" if m.file_type == "poll" else m.text,  # polls are forwarded as text
            file_url=m.file_url,
            file_type=None if m.file_type == "poll" else m.file_type,
            file_name=m.file_name,
            file_size=m.file_size,
            file_key=m.file_key,
            sticker_id=m.sticker_id,
            duration=m.duration,
            # Forwarding your own message from Saved Messages etc. keeps you as the author
            forward_from_user_id=author_id,
            forward_from_name=author_name,
            album_id=album_map.get(m.album_id) if m.album_id else None,
        )
        db.add(copy)
        copies.append(copy)
    await db.flush()
    target.last_read_message_id = copies[-1].id
    await db.commit()

    outs: list[MessageOut] = []
    targets = await member_ids(db, target.chat_id)
    for c in copies:
        loaded = await load_message(db, c.id)
        assert loaded is not None
        out = message_out(loaded)
        outs.append(out)
        await manager.send_to_users(targets, "message_new", {"message": out})
    return outs


async def set_pinned(db: AsyncSession, chat: Chat, membership: ChatMember, message_id: int | None) -> None:
    from app.services.rights import has_right

    if chat.type in (ChatType.GROUP, ChatType.CHANNEL) and not has_right(chat, membership, "pin_messages"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only admins can pin messages")
    if message_id is not None:
        msg = await db.get(Message, message_id)
        if msg is None or msg.chat_id != chat.id or msg.deleted:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    chat.pinned_message_id = message_id
    await db.commit()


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
