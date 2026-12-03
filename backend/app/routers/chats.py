from fastapi import APIRouter, File, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import func, or_, select

from app.config import settings
from app.core.deps import CurrentUser, DbSession
from app.models import Chat, ChatMember, ChatType, MemberRole, Message, User
from app.schemas.chat import ArchiveRequest
from app.schemas import (
    ChannelCreate,
    ChatOut,
    PublicChatOut,
    ChatUpdate,
    GroupCreate,
    MemberRoleUpdate,
    MembersAdd,
    PrivateChatCreate,
    ReadRequest,
)
from app.services import chat_service, message_service
from app.services.storage import get_storage, key_from_url
from app.websocket.manager import manager

router = APIRouter(prefix="/api/chats", tags=["chats"])


async def _existing_user_ids(db: DbSession, ids: list[int]) -> set[int]:
    if not ids:
        return set()
    res = await db.execute(select(User.id).where(User.id.in_(ids)))
    return set(res.scalars().all())


@router.get("", response_model=list[ChatOut])
async def list_chats(db: DbSession, user: CurrentUser) -> list[ChatOut]:
    return await chat_service.list_user_chats(db, user.id)


@router.post("/private", response_model=ChatOut)
async def open_private_chat(
    data: PrivateChatCreate, db: DbSession, user: CurrentUser, response: Response
) -> ChatOut:
    chat, created = await chat_service.get_or_create_private_chat(db, user, data.user_id)
    if created:
        response.status_code = status.HTTP_201_CREATED
    return await chat_service.build_chat_out(db, chat.id, user.id)


@router.post("/saved", response_model=ChatOut)
async def open_saved_messages(db: DbSession, user: CurrentUser) -> ChatOut:
    chat = await chat_service.get_or_create_saved_chat(db, user)
    return await chat_service.build_chat_out(db, chat.id, user.id)


@router.post("/group", response_model=ChatOut, status_code=status.HTTP_201_CREATED)
async def create_group(data: GroupCreate, db: DbSession, user: CurrentUser) -> ChatOut:
    wanted = sorted({uid for uid in data.member_ids if uid != user.id})
    found = await _existing_user_ids(db, wanted)
    missing = [uid for uid in wanted if uid not in found]
    if missing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=f"Users not found: {missing}"
        )
    chat = Chat(type=ChatType.GROUP.value, title=data.title, created_by_id=user.id)
    chat.members = [ChatMember(user_id=user.id, role=MemberRole.ADMIN.value)] + [
        ChatMember(user_id=uid, role=MemberRole.MEMBER.value) for uid in wanted
    ]
    db.add(chat)
    await db.commit()
    await chat_service.broadcast_chat(db, chat.id, "chat_created", wanted)
    return await chat_service.build_chat_out(db, chat.id, user.id)


async def _username_free(db: DbSession, username: str, chat_id: int | None = None) -> None:
    res = await db.execute(select(User.id).where(User.username == username))
    taken = res.scalar_one_or_none() is not None
    if not taken:
        q = select(Chat.id).where(Chat.username == username)
        if chat_id is not None:
            q = q.where(Chat.id != chat_id)
        taken = (await db.execute(q)).scalar_one_or_none() is not None
    if taken:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This link is already taken")


async def _public_out(db: DbSession, chat: Chat, user_id: int) -> PublicChatOut:
    count = (await db.execute(select(func.count()).select_from(ChatMember).where(ChatMember.chat_id == chat.id))).scalar_one()
    joined = await chat_service.get_membership(db, chat.id, user_id) is not None
    return PublicChatOut(
        id=chat.id,
        type=chat.type,
        title=chat.title or "",
        avatar_url=chat.avatar_url,
        description=chat.description or "",
        username=chat.username,
        members_count=int(count),
        joined=joined,
    )


@router.post("/channel", response_model=ChatOut, status_code=status.HTTP_201_CREATED)
async def create_channel(data: ChannelCreate, db: DbSession, user: CurrentUser) -> ChatOut:
    """Create a broadcast channel: only admins post, subscribers read."""
    if data.username:
        await _username_free(db, data.username)
    wanted = sorted({uid for uid in data.member_ids if uid != user.id})
    found = await _existing_user_ids(db, wanted)
    wanted = [uid for uid in wanted if uid in found]
    chat = Chat(
        type=ChatType.CHANNEL.value,
        title=data.title,
        description=data.description.strip(),
        username=data.username,
        created_by_id=user.id,
    )
    chat.members = [ChatMember(user_id=user.id, role=MemberRole.ADMIN.value)] + [
        ChatMember(user_id=uid, role=MemberRole.MEMBER.value) for uid in wanted
    ]
    db.add(chat)
    await db.commit()
    await chat_service.broadcast_chat(db, chat.id, "chat_created", wanted)
    return await chat_service.build_chat_out(db, chat.id, user.id)


@router.get("/public/search", response_model=list[PublicChatOut])
async def search_public(db: DbSession, user: CurrentUser, q: str = Query(min_length=1, max_length=64)) -> list[PublicChatOut]:
    """Find public channels by link or name."""
    term = q.strip().lstrip("@").lower()
    if not term:
        return []
    like = "%" + term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    res = await db.execute(
        select(Chat)
        .where(
            Chat.type == ChatType.CHANNEL.value,
            Chat.username.is_not(None),
            or_(Chat.username.like(like, escape="\\"), func.lower(Chat.title).like(like, escape="\\")),
        )
        .limit(20)
    )
    return [await _public_out(db, c, user.id) for c in res.scalars().all()]


@router.get("/public/{username}", response_model=PublicChatOut)
async def public_chat(username: str, db: DbSession, user: CurrentUser) -> PublicChatOut:
    res = await db.execute(select(Chat).where(Chat.username == username.lower().lstrip("@")))
    chat = res.scalar_one_or_none()
    if chat is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Channel not found")
    return await _public_out(db, chat, user.id)


@router.post("/{chat_id}/join", response_model=ChatOut)
async def join_chat(chat_id: int, db: DbSession, user: CurrentUser) -> ChatOut:
    chat = await chat_service.get_chat_or_404(db, chat_id)
    if chat.type != ChatType.CHANNEL or not chat.username:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Channel not found")
    if await chat_service.get_membership(db, chat_id, user.id) is None:
        db.add(ChatMember(chat_id=chat_id, user_id=user.id, role=MemberRole.MEMBER.value))
        await db.commit()
        await chat_service.broadcast_chat(db, chat_id, "chat_created", [user.id])
        admins = await db.execute(
            select(ChatMember.user_id).where(ChatMember.chat_id == chat_id, ChatMember.role == MemberRole.ADMIN.value)
        )
        await chat_service.broadcast_chat(db, chat_id, "chat_updated", list(admins.scalars().all()))
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.get("/{chat_id}", response_model=ChatOut)
async def get_chat(chat_id: int, db: DbSession, user: CurrentUser) -> ChatOut:
    await chat_service.require_member(db, chat_id, user.id)
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.patch("/{chat_id}", response_model=ChatOut)
async def update_group(chat_id: int, data: ChatUpdate, db: DbSession, user: CurrentUser) -> ChatOut:
    chat, _ = await chat_service.require_group_admin(db, chat_id, user.id)
    if data.title is not None:
        chat.title = data.title
    if data.description is not None:
        chat.description = data.description.strip()
    if data.username is not None:
        if chat.type != ChatType.CHANNEL:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only channels can have a public link")
        if data.username:
            await _username_free(db, data.username, chat.id)
        chat.username = data.username or None
    if data.forum is not None:
        if chat.type != ChatType.GROUP:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only groups can have topics")
        chat.forum = data.forum
    if data.comments is not None:
        if chat.type != ChatType.CHANNEL:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Comments are for channels")
        chat.comments = data.comments
    await db.commit()
    await chat_service.broadcast_chat(db, chat_id, "chat_updated")
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.post("/{chat_id}/avatar", response_model=ChatOut)
async def upload_group_avatar(
    chat_id: int, db: DbSession, user: CurrentUser, file: UploadFile = File(...)
) -> ChatOut:
    chat, _ = await chat_service.require_group_admin(db, chat_id, user.id)
    storage = get_storage()
    stored = await storage.save(file, "avatars", settings.max_avatar_bytes)
    if not stored.is_image:
        await storage.delete(stored.key)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Group photo must be an image (JPG, PNG, GIF or WEBP)",
        )
    old_key = key_from_url(chat.avatar_url)
    chat.avatar_url = stored.url
    await db.commit()
    if old_key:
        await storage.delete(old_key)
    await chat_service.broadcast_chat(db, chat_id, "chat_updated")
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.delete("/{chat_id}/avatar", response_model=ChatOut)
async def delete_group_avatar(chat_id: int, db: DbSession, user: CurrentUser) -> ChatOut:
    chat, _ = await chat_service.require_group_admin(db, chat_id, user.id)
    old_key = key_from_url(chat.avatar_url)
    chat.avatar_url = None
    await db.commit()
    if old_key:
        await get_storage().delete(old_key)
    await chat_service.broadcast_chat(db, chat_id, "chat_updated")
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.post("/{chat_id}/members", response_model=ChatOut)
async def add_members(chat_id: int, data: MembersAdd, db: DbSession, user: CurrentUser) -> ChatOut:
    await chat_service.require_group_admin(db, chat_id, user.id)
    current = set(await chat_service.member_ids(db, chat_id))
    wanted = sorted({uid for uid in data.user_ids if uid not in current})
    found = await _existing_user_ids(db, wanted)
    missing = [uid for uid in wanted if uid not in found]
    if missing:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Users not found: {missing}")
    if not wanted:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="These users are already in the group"
        )
    for uid in wanted:
        db.add(ChatMember(chat_id=chat_id, user_id=uid, role=MemberRole.MEMBER.value))
    await db.commit()
    await chat_service.broadcast_chat(db, chat_id, "chat_created", wanted)
    await chat_service.broadcast_chat(db, chat_id, "chat_updated", list(current))
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.delete("/{chat_id}/members/{member_id}", response_model=ChatOut)
async def remove_member(chat_id: int, member_id: int, db: DbSession, user: CurrentUser) -> ChatOut:
    await chat_service.require_group_admin(db, chat_id, user.id)
    if member_id == user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Use 'Leave group' to leave the group"
        )
    target = await chat_service.get_membership(db, chat_id, member_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User is not in this group")
    await db.delete(target)
    await db.commit()
    await manager.send_to_user(member_id, "chat_removed", {"chat_id": chat_id})
    await chat_service.broadcast_chat(db, chat_id, "chat_updated")
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.patch("/{chat_id}/members/{member_id}", response_model=ChatOut)
async def set_member_role(
    chat_id: int, member_id: int, data: MemberRoleUpdate, db: DbSession, user: CurrentUser
) -> ChatOut:
    await chat_service.require_group_admin(db, chat_id, user.id)
    target = await chat_service.get_membership(db, chat_id, member_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User is not in this group")
    if data.role == MemberRole.MEMBER and target.role == MemberRole.ADMIN:
        res = await db.execute(
            select(ChatMember.id).where(
                ChatMember.chat_id == chat_id, ChatMember.role == MemberRole.ADMIN.value
            )
        )
        if len(res.scalars().all()) <= 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST, detail="A group must have at least one admin"
            )
    target.role = data.role
    await db.commit()
    await chat_service.broadcast_chat(db, chat_id, "chat_updated")
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.post("/{chat_id}/leave", status_code=status.HTTP_204_NO_CONTENT)
async def leave_group(chat_id: int, db: DbSession, user: CurrentUser) -> None:
    chat, membership = await chat_service.require_member(db, chat_id, user.id)
    if chat.type not in (ChatType.GROUP, ChatType.CHANNEL):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You can only leave groups and channels")
    was_admin = membership.role == MemberRole.ADMIN
    await db.delete(membership)
    await db.flush()

    res = await db.execute(
        select(ChatMember)
        .where(ChatMember.chat_id == chat_id)
        .order_by(ChatMember.joined_at, ChatMember.id)
    )
    remaining = list(res.scalars().all())
    if not remaining:
        # Last member left: remove the group with its files
        files = await db.execute(
            select(Message.file_key).where(Message.chat_id == chat_id, Message.file_key.is_not(None))
        )
        keys = [k for k in files.scalars().all() if k]
        avatar_key = key_from_url(chat.avatar_url)
        await db.delete(chat)
        await db.commit()
        storage = get_storage()
        for key in keys + ([avatar_key] if avatar_key else []):
            await storage.delete(key)
    else:
        if was_admin and not any(m.role == MemberRole.ADMIN for m in remaining):
            remaining[0].role = MemberRole.ADMIN.value
        await db.commit()
        await chat_service.broadcast_chat(db, chat_id, "chat_updated")
    await manager.send_to_user(user.id, "chat_removed", {"chat_id": chat_id})


@router.post("/{chat_id}/archive", response_model=ChatOut)
async def archive_chat(chat_id: int, data: ArchiveRequest, db: DbSession, user: CurrentUser) -> ChatOut:
    """Move a chat to (or out of) your Archive. Only affects you."""
    _, membership = await chat_service.require_member(db, chat_id, user.id)
    membership.archived = data.archived
    await db.commit()
    out = await chat_service.build_chat_out(db, chat_id, user.id)
    await manager.send_to_user(user.id, "chat_updated", out)
    return out


@router.post("/{chat_id}/read")
async def mark_read(chat_id: int, data: ReadRequest, db: DbSession, user: CurrentUser) -> dict:
    _, membership = await chat_service.require_member(db, chat_id, user.id)
    return await message_service.mark_read(db, membership, data.message_id)
