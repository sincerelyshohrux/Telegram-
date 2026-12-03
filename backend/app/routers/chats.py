from fastapi import APIRouter, File, HTTPException, Response, UploadFile, status
from sqlalchemy import select

from app.config import settings
from app.core.deps import CurrentUser, DbSession
from app.models import Chat, ChatMember, ChatType, MemberRole, Message, User
from app.schemas import (
    ChatOut,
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


@router.get("/{chat_id}", response_model=ChatOut)
async def get_chat(chat_id: int, db: DbSession, user: CurrentUser) -> ChatOut:
    await chat_service.require_member(db, chat_id, user.id)
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.patch("/{chat_id}", response_model=ChatOut)
async def update_group(chat_id: int, data: ChatUpdate, db: DbSession, user: CurrentUser) -> ChatOut:
    chat, _ = await chat_service.require_group_admin(db, chat_id, user.id)
    chat.title = data.title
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
    if chat.type != ChatType.GROUP:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You can only leave groups")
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


@router.post("/{chat_id}/read")
async def mark_read(chat_id: int, data: ReadRequest, db: DbSession, user: CurrentUser) -> dict:
    _, membership = await chat_service.require_member(db, chat_id, user.id)
    return await message_service.mark_read(db, membership, data.message_id)
