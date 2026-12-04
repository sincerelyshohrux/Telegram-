import json
from collections import defaultdict

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import utcnow
from app.models import Chat, ChatMember, ChatType, MemberRole, Message, User
from app.schemas import ChatMemberOut, ChatOut
from app.services.serializers import message_brief, message_out, user_out
from app.websocket.manager import manager


def message_load_options():
    return (
        selectinload(Message.sender),
        selectinload(Message.reactions),
        selectinload(Message.reply_to).selectinload(Message.sender),
    )


async def get_chat_or_404(db: AsyncSession, chat_id: int) -> Chat:
    chat = await db.get(Chat, chat_id)
    if chat is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chat not found")
    return chat


async def get_membership(db: AsyncSession, chat_id: int, user_id: int) -> ChatMember | None:
    res = await db.execute(
        select(ChatMember).where(ChatMember.chat_id == chat_id, ChatMember.user_id == user_id)
    )
    return res.scalar_one_or_none()


async def require_member(db: AsyncSession, chat_id: int, user_id: int) -> tuple[Chat, ChatMember]:
    chat = await get_chat_or_404(db, chat_id)
    membership = await get_membership(db, chat_id, user_id)
    if membership is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="You are not a member of this chat"
        )
    return chat, membership


async def require_group_admin(
    db: AsyncSession, chat_id: int, user_id: int
) -> tuple[Chat, ChatMember]:
    chat, membership = await require_member(db, chat_id, user_id)
    if chat.type not in (ChatType.GROUP, ChatType.CHANNEL):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This is not a group chat")
    if membership.role != MemberRole.ADMIN:
        kind = "channel" if chat.type == ChatType.CHANNEL else "group"
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=f"Only {kind} admins can do this"
        )
    return chat, membership


async def member_ids(db: AsyncSession, chat_id: int) -> list[int]:
    res = await db.execute(select(ChatMember.user_id).where(ChatMember.chat_id == chat_id))
    return list(res.scalars().all())


async def contact_ids(db: AsyncSession, user_id: int) -> set[int]:
    """All users that share at least one chat with `user_id`."""
    my_chats = select(ChatMember.chat_id).where(ChatMember.user_id == user_id)
    res = await db.execute(
        select(ChatMember.user_id)
        .where(ChatMember.chat_id.in_(my_chats), ChatMember.user_id != user_id)
        .distinct()
    )
    return set(res.scalars().all())


async def build_chats_out(db: AsyncSession, chats: list[Chat], me_id: int) -> list[ChatOut]:
    if not chats:
        return []
    ids = [c.id for c in chats]

    members_res = await db.execute(
        select(ChatMember)
        .options(selectinload(ChatMember.user))
        .where(ChatMember.chat_id.in_(ids))
        .order_by(ChatMember.joined_at, ChatMember.id)
    )
    members_by_chat: dict[int, list[ChatMember]] = defaultdict(list)
    for m in members_res.scalars().all():
        members_by_chat[m.chat_id].append(m)

    last_ids_res = await db.execute(
        select(func.max(Message.id))
        .where(Message.chat_id.in_(ids), Message.deleted.is_(False), Message.thread_root_id.is_(None))
        .group_by(Message.chat_id)
    )
    last_ids = [i for i in last_ids_res.scalars().all() if i is not None]
    last_by_chat: dict[int, Message] = {}
    if last_ids:
        msgs = await db.execute(
            select(Message).options(*message_load_options()).where(Message.id.in_(last_ids))
        )
        for msg in msgs.scalars().all():
            last_by_chat[msg.chat_id] = msg

    pinned_ids = [c.pinned_message_id for c in chats if c.pinned_message_id]
    pinned_by_id: dict[int, Message] = {}
    if pinned_ids:
        pres = await db.execute(
            select(Message).options(selectinload(Message.sender)).where(Message.id.in_(pinned_ids))
        )
        pinned_by_id = {m.id: m for m in pres.scalars().all()}

    unread_res = await db.execute(
        select(Message.chat_id, func.count(Message.id))
        .join(
            ChatMember,
            and_(ChatMember.chat_id == Message.chat_id, ChatMember.user_id == me_id),
        )
        .where(
            Message.chat_id.in_(ids),
            Message.deleted.is_(False),
            Message.thread_root_id.is_(None),
            or_(Message.sender_id != me_id, Message.sender_id.is_(None)),
            Message.id > func.coalesce(ChatMember.last_read_message_id, 0),
        )
        .group_by(Message.chat_id)
    )
    unread_by_chat = {cid: cnt for cid, cnt in unread_res.all()}

    from app.services.contacts import contact_names

    peer_ids = {m.user_id for ms in members_by_chat.values() for m in ms if m.user_id != me_id}
    saved_names = await contact_names(db, me_id, peer_ids)
    from app.services.blocks import blocked_ids

    my_blocked = await blocked_ids(db, me_id)

    from app.services import rights as rights_svc

    disc_ids = {c.discussion_chat_id for c in chats if c.discussion_chat_id}
    disc_titles: dict[int, str] = {}
    if disc_ids:
        dres = await db.execute(select(Chat.id, Chat.title).where(Chat.id.in_(disc_ids)))
        disc_titles = {cid: t or "" for cid, t in dres.all()}

    def member_out(chat: Chat, m: ChatMember) -> ChatMemberOut:
        admin = m.role == MemberRole.ADMIN
        return ChatMemberOut(
            user=user_out(m.user), role=m.role, joined_at=m.joined_at,
            is_owner=rights_svc.is_owner(chat, m), rights=rights_svc.rights_of(chat, m) if admin else [],
            title=m.admin_title if admin else None,
        )

    def allowed_reactions(chat: Chat) -> list[str] | None:
        if chat.reactions is None:
            return None
        try:
            return [str(r) for r in json.loads(chat.reactions)]
        except ValueError:
            return None

    # Secret chats: which device keys are bound, and their public keys
    from app.models import SecretKey

    key_ids = {k for c in chats if c.type == ChatType.SECRET for k in (c.secret_initiator_key_id, c.secret_peer_key_id) if k}
    keys: dict[int, SecretKey] = {}
    if key_ids:
        kres = await db.execute(select(SecretKey).where(SecretKey.id.in_(key_ids)))
        keys = {k.id: k for k in kres.scalars().all()}

    def secret_info(chat: Chat) -> dict | None:
        if chat.type != ChatType.SECRET:
            return None
        ik = keys.get(chat.secret_initiator_key_id) if chat.secret_initiator_key_id else None
        pk = keys.get(chat.secret_peer_key_id) if chat.secret_peer_key_id else None
        is_initiator = chat.created_by_id == me_id
        mine, theirs = (ik, pk) if is_initiator else (pk, ik)
        state = chat.secret_state or "pending"
        if state == "active" and (ik is None or pk is None):
            state = "closed"  # a device logged out: the keys are gone
        return {
            "state": state, "is_initiator": is_initiator,
            "my_key_id": mine.id if mine else None,
            "peer_key_id": theirs.id if theirs else None,
            "peer_public_key": theirs.public_key if theirs else None,
        }

    result: list[ChatOut] = []
    for chat in chats:
        members = members_by_chat.get(chat.id, [])
        me = next((m for m in members if m.user_id == me_id), None)
        if me is None:
            continue
        others = [m for m in members if m.user_id != me_id]
        peer = None
        title = chat.title or ""
        avatar = chat.avatar_url
        is_saved = chat.type == ChatType.PRIVATE and chat.private_key == _private_key(me_id, me_id)
        if is_saved:
            title = "Saved Messages"
            avatar = None
        elif chat.type in (ChatType.PRIVATE, ChatType.SECRET):
            peer_member = others[0] if others else None
            if peer_member is not None:
                peer = user_out(peer_member.user)
                title = saved_names.get(peer.id, peer.display_name)
                avatar = peer.avatar_url
            else:
                title = "Deleted account"
        visible_members = members
        if chat.type == ChatType.CHANNEL and me.role != MemberRole.ADMIN:
            # subscribers only see the admins (and themselves), not the subscriber list
            visible_members = [m for m in members if m.role == MemberRole.ADMIN or m.user_id == me_id]
        pinned = pinned_by_id.get(chat.pinned_message_id) if chat.pinned_message_id else None
        read_positions = [m.last_read_message_id for m in others if m.last_read_message_id]
        if chat.type == ChatType.CHANNEL:
            read_positions = []  # no read receipts in channels
        last = last_by_chat.get(chat.id)
        result.append(
            ChatOut(
                id=chat.id,
                type=chat.type,
                title=title,
                avatar_url=avatar,
                created_at=chat.created_at,
                created_by_id=chat.created_by_id,
                peer=peer,
                members=[member_out(chat, m) for m in visible_members],
                my_role=me.role,
                last_message=message_out(last) if last else None,
                unread_count=unread_by_chat.get(chat.id, 0),
                last_read_message_id=me.last_read_message_id,
                others_read_up_to=max(read_positions) if read_positions else None,
                pinned_message=message_brief(pinned) if pinned and not pinned.deleted else None,
                is_saved=is_saved,
                archived=me.archived,
                forum=bool(chat.forum),
                comments=bool(chat.comments),
                blocked=bool(peer and peer.id in my_blocked),
                muted_until=me.muted_until if me.muted_until and me.muted_until > utcnow() else None,
                description=chat.description or "",
                username=chat.username,
                members_count=len(members),
                is_owner=rights_svc.is_owner(chat, me),
                my_rights=rights_svc.rights_of(chat, me),
                signatures=bool(chat.signatures),
                allowed_reactions=allowed_reactions(chat),
                discussion_chat_id=chat.discussion_chat_id,
                discussion_title=disc_titles.get(chat.discussion_chat_id) if chat.discussion_chat_id else None,
                color=chat.color,
                ttl_seconds=chat.ttl_seconds,
                secret=secret_info(chat),
                draft={"text": me.draft_text, "updated_at": me.draft_updated_at} if me and me.draft_text else None,
            )
        )

    result.sort(
        key=lambda c: (c.last_message.created_at if c.last_message else c.created_at),
        reverse=True,
    )
    return result


async def list_user_chats(db: AsyncSession, user_id: int) -> list[ChatOut]:
    res = await db.execute(
        select(Chat).join(ChatMember, ChatMember.chat_id == Chat.id).where(ChatMember.user_id == user_id)
    )
    return await build_chats_out(db, list(res.scalars().all()), user_id)


async def build_chat_out(db: AsyncSession, chat_id: int, user_id: int) -> ChatOut:
    chat = await get_chat_or_404(db, chat_id)
    built = await build_chats_out(db, [chat], user_id)
    if not built:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="You are not a member of this chat"
        )
    return built[0]


async def broadcast_chat(
    db: AsyncSession, chat_id: int, event_type: str, user_ids: list[int] | None = None
) -> None:
    """Send a per-recipient ChatOut (unread counts differ per user) to chat members."""
    targets = user_ids if user_ids is not None else await member_ids(db, chat_id)
    for uid in targets:
        if not manager.is_online(uid):
            continue
        try:
            chat_out = await build_chat_out(db, chat_id, uid)
        except HTTPException:
            continue
        await manager.send_to_user(uid, event_type, chat_out)


def _private_key(a: int, b: int) -> str:
    lo, hi = sorted((a, b))
    return f"{lo}:{hi}"


async def get_or_create_saved_chat(db: AsyncSession, me: User) -> Chat:
    """"Saved Messages": a private chat whose only member is you."""
    key = _private_key(me.id, me.id)
    existing = (await db.execute(select(Chat).where(Chat.private_key == key))).scalar_one_or_none()
    if existing is not None:
        return existing
    chat = Chat(type=ChatType.PRIVATE.value, private_key=key, created_by_id=me.id)
    chat.members = [ChatMember(user_id=me.id, role=MemberRole.MEMBER.value)]
    db.add(chat)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        return (await db.execute(select(Chat).where(Chat.private_key == key))).scalar_one()
    return chat


async def get_or_create_private_chat(db: AsyncSession, me: User, other_id: int) -> tuple[Chat, bool]:
    if other_id == me.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="You cannot start a chat with yourself"
        )
    other = await db.get(User, other_id)
    if other is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    key = _private_key(me.id, other_id)
    existing = await db.execute(select(Chat).where(Chat.private_key == key))
    chat = existing.scalar_one_or_none()
    if chat is not None:
        return chat, False

    chat = Chat(type=ChatType.PRIVATE.value, private_key=key, created_by_id=me.id)
    chat.members = [
        ChatMember(user_id=me.id, role=MemberRole.MEMBER.value),
        ChatMember(user_id=other_id, role=MemberRole.MEMBER.value),
    ]
    db.add(chat)
    try:
        await db.commit()
    except IntegrityError:
        # Created concurrently by the other user — use theirs
        await db.rollback()
        existing = await db.execute(select(Chat).where(Chat.private_key == key))
        return existing.scalar_one(), False
    return chat, True
