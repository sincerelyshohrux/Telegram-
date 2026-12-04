import json
import logging

from fastapi import (
    APIRouter,
    File,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import selectinload

from app.config import settings
from app.core.deps import CurrentUser, DbSession, current_session_id
from app.models import (
    Chat,
    ChatBan,
    ChatMember,
    ChatReport,
    ChatType,
    MemberRole,
    Message,
    User,
)
from app.schemas import (
    ChannelCreate,
    ChatOut,
    ChatUpdate,
    GroupCreate,
    MemberRoleUpdate,
    MembersAdd,
    PrivateChatCreate,
    PublicChatOut,
    ReadRequest,
)
from app.schemas.chat import ArchiveRequest, ReportIn
from app.schemas.user import UserOut
from app.services import chat_service, message_service
from app.services.rights import (
    clean_rights,
    has_right,
    is_owner,
    require_right,
    rights_of,
)
from app.services.serializers import user_out
from app.services.storage import get_storage, key_from_url
from app.websocket.manager import manager

router = APIRouter(prefix="/api/chats", tags=["chats"])


async def _existing_user_ids(db: DbSession, ids: list[int]) -> set[int]:
    if not ids:
        return set()
    res = await db.execute(select(User.id).where(User.id.in_(ids)))
    return set(res.scalars().all())


@router.get("", response_model=list[ChatOut])
async def list_chats(db: DbSession, user: CurrentUser, request: Request) -> list[ChatOut]:
    from app.routers.secret import visible_to_session

    chats = await chat_service.list_user_chats(db, user.id)
    return await visible_to_session(db, chats, user.id, current_session_id(request))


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
    await ensure_not_banned(db, chat_id, user.id)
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
    chat, _ = await require_right(db, chat_id, user.id, "change_info")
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
    if data.signatures is not None:
        if chat.type != ChatType.CHANNEL:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Signatures are for channels")
        chat.signatures = data.signatures
    if data.reactions_mode is not None:
        if data.reactions_mode == "all":
            chat.reactions = None
        elif data.reactions_mode == "none":
            chat.reactions = "[]"
        else:
            picked = list(dict.fromkeys(r.strip() for r in data.reactions if 0 < len(r.strip()) <= 16))
            chat.reactions = json.dumps(picked)
    if data.discussion_chat_id is not None:
        if chat.type != ChatType.CHANNEL:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only channels have a discussion group")
        if data.discussion_chat_id == 0:
            chat.discussion_chat_id = None
        else:
            group = await db.get(Chat, data.discussion_chat_id)
            gm = await chat_service.get_membership(db, data.discussion_chat_id, user.id)
            if group is None or group.type != ChatType.GROUP or gm is None or gm.role != MemberRole.ADMIN:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                    detail="Pick a group where you are an admin")
            chat.discussion_chat_id = group.id
    if data.color is not None:
        chat.color = None if data.color < 0 else data.color
    await db.commit()
    await chat_service.broadcast_chat(db, chat_id, "chat_updated")
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.post("/{chat_id}/avatar", response_model=ChatOut)
async def upload_group_avatar(
    chat_id: int, db: DbSession, user: CurrentUser, file: UploadFile = File(...)
) -> ChatOut:
    chat, _ = await require_right(db, chat_id, user.id, "change_info")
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
    chat, _ = await require_right(db, chat_id, user.id, "change_info")
    old_key = key_from_url(chat.avatar_url)
    chat.avatar_url = None
    await db.commit()
    if old_key:
        await get_storage().delete(old_key)
    await chat_service.broadcast_chat(db, chat_id, "chat_updated")
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.post("/{chat_id}/members", response_model=ChatOut)
async def add_members(chat_id: int, data: MembersAdd, db: DbSession, user: CurrentUser) -> ChatOut:
    await require_right(db, chat_id, user.id, "invite_users")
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
    # Adding someone back lifts their removal
    await db.execute(delete(ChatBan).where(ChatBan.chat_id == chat_id, ChatBan.user_id.in_(wanted)))
    await db.commit()
    await chat_service.broadcast_chat(db, chat_id, "chat_created", wanted)
    await chat_service.broadcast_chat(db, chat_id, "chat_updated", list(current))
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.delete("/{chat_id}/members/{member_id}", response_model=ChatOut)
async def remove_member(chat_id: int, member_id: int, db: DbSession, user: CurrentUser) -> ChatOut:
    chat, me = await require_right(db, chat_id, user.id, "ban_users")
    if member_id == user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="Use 'Leave group' to leave the group"
        )
    target = await chat_service.get_membership(db, chat_id, member_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User is not in this group")
    if is_owner(chat, target):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="The owner can't be removed")
    if target.role == MemberRole.ADMIN and not has_right(chat, me, "add_admins"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can't remove admins")
    await db.delete(target)
    if await db.scalar(select(ChatBan.id).where(ChatBan.chat_id == chat_id, ChatBan.user_id == member_id)) is None:
        db.add(ChatBan(chat_id=chat_id, user_id=member_id, banned_by_id=user.id))
    await db.commit()
    await manager.send_to_user(member_id, "chat_removed", {"chat_id": chat_id})
    await chat_service.broadcast_chat(db, chat_id, "chat_updated")
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.patch("/{chat_id}/members/{member_id}", response_model=ChatOut)
async def set_member_role(
    chat_id: int, member_id: int, data: MemberRoleUpdate, db: DbSession, user: CurrentUser
) -> ChatOut:
    """Promote/demote a member, or change an admin's rights and title."""
    chat, me = await require_right(db, chat_id, user.id, "add_admins")
    target = await chat_service.get_membership(db, chat_id, member_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User is not in this group")
    if is_owner(chat, target) and member_id != user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="The owner's rights can't be changed")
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
        if is_owner(chat, target):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="The owner is always an admin")
    target.role = data.role
    if data.role == MemberRole.ADMIN:
        if not is_owner(chat, target):
            wanted = clean_rights(chat, data.rights)
            mine = set(rights_of(chat, me))
            if not is_owner(chat, me) and not set(wanted) <= mine:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN,
                                    detail="You can't give rights you don't have")
            target.admin_rights = json.dumps(wanted)
        target.admin_title = (data.title or "").strip() or None
    else:
        target.admin_rights = None
        target.admin_title = None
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


# ---------------------------------------------------------------- removed users, reports
async def ensure_not_banned(db, chat_id: int, user_id: int) -> None:
    if await db.scalar(select(ChatBan.id).where(ChatBan.chat_id == chat_id, ChatBan.user_id == user_id)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You were removed from this chat by its admins")


@router.get("/{chat_id}/banned", response_model=list[UserOut])
async def banned_users(chat_id: int, db: DbSession, user: CurrentUser) -> list[UserOut]:
    await require_right(db, chat_id, user.id, "ban_users")
    res = await db.execute(
        select(ChatBan).options(selectinload(ChatBan.user)).where(ChatBan.chat_id == chat_id).order_by(ChatBan.id.desc())
    )
    return [user_out(b.user) for b in res.scalars().all()]


@router.delete("/{chat_id}/banned/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unban_user(chat_id: int, user_id: int, db: DbSession, user: CurrentUser) -> None:
    await require_right(db, chat_id, user.id, "ban_users")
    await db.execute(delete(ChatBan).where(ChatBan.chat_id == chat_id, ChatBan.user_id == user_id))
    await db.commit()


@router.post("/{chat_id}/report", status_code=status.HTTP_204_NO_CONTENT)
async def report_chat(chat_id: int, data: ReportIn, db: DbSession, user: CurrentUser) -> None:
    """Report a chat (or some of its messages). Reports are stored for the server owner."""
    chat = await chat_service.get_chat_or_404(db, chat_id)
    is_member = await chat_service.get_membership(db, chat_id, user.id) is not None
    if not is_member and not (chat.type == ChatType.CHANNEL and chat.username):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Chat not found")
    ids: list[int] = []
    if data.message_ids:
        res = await db.execute(select(Message.id).where(Message.chat_id == chat_id, Message.id.in_(data.message_ids)))
        ids = sorted(res.scalars().all())
    db.add(ChatReport(chat_id=chat_id, reporter_id=user.id, reason=data.reason, comment=data.comment.strip(),
                      message_ids=json.dumps(ids)))
    await db.commit()
    logging.getLogger("chatgram.reports").warning(
        "report: chat=%s reason=%s by user=%s messages=%s", chat_id, data.reason, user.id, ids)
