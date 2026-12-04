"""Mute, block, invite links and scheduled messages."""

import asyncio
import logging
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.orm import selectinload

from app.core.deps import CurrentUser, DbSession
from app.database import SessionLocal, utcnow
from app.models import Chat, ChatInvite, ChatMember, ChatType, MemberRole, ScheduledMessage, User, UserBlock
from app.schemas import ChatOut
from app.schemas.chat import MuteRequest
from app.schemas.message import MAX_TEXT_LENGTH
from app.schemas.user import UserOut
from app.services import chat_service, message_service
from app.services.serializers import user_out
from app.websocket.manager import manager

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["extras"])

FOREVER = datetime(2100, 1, 1, tzinfo=timezone.utc)


# ---------------------------------------------------------------- mute
@router.post("/chats/{chat_id}/mute", response_model=ChatOut)
async def mute_chat(chat_id: int, data: MuteRequest, db: DbSession, user: CurrentUser) -> ChatOut:
    _, membership = await chat_service.require_member(db, chat_id, user.id)
    if data.seconds is None:
        membership.muted_until = None
    elif data.seconds == 0:
        membership.muted_until = FOREVER
    else:
        membership.muted_until = utcnow() + timedelta(seconds=data.seconds)
    await db.commit()
    out = await chat_service.build_chat_out(db, chat_id, user.id)
    await manager.send_to_user(user.id, "chat_updated", out)
    return out


# ---------------------------------------------------------------- block
@router.get("/blocked", response_model=list[UserOut])
async def blocked_users(db: DbSession, user: CurrentUser) -> list[UserOut]:
    res = await db.execute(
        select(UserBlock).options(selectinload(UserBlock.blocked)).where(UserBlock.blocker_id == user.id).order_by(UserBlock.id.desc())
    )
    return [user_out(b.blocked) for b in res.scalars().all()]


async def _refresh_private_chat(db: DbSession, me: int, other: int) -> None:
    res = await db.execute(
        select(ChatMember.chat_id)
        .join(Chat, Chat.id == ChatMember.chat_id)
        .where(Chat.type == ChatType.PRIVATE.value, ChatMember.user_id == other, ChatMember.chat_id.in_(
            select(ChatMember.chat_id).where(ChatMember.user_id == me)
        ))
    )
    for chat_id in res.scalars().all():
        await manager.send_to_user(me, "chat_updated", await chat_service.build_chat_out(db, chat_id, me))


@router.post("/users/{user_id}/block", status_code=status.HTTP_204_NO_CONTENT)
async def block_user(user_id: int, db: DbSession, user: CurrentUser) -> Response:
    if user_id == user.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You can't block yourself")
    if await db.get(User, user_id) is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    exists = await db.execute(select(UserBlock.id).where(UserBlock.blocker_id == user.id, UserBlock.blocked_id == user_id))
    if exists.scalar_one_or_none() is None:
        db.add(UserBlock(blocker_id=user.id, blocked_id=user_id))
        await db.commit()
    await _refresh_private_chat(db, user.id, user_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/users/{user_id}/block", status_code=status.HTTP_204_NO_CONTENT)
async def unblock_user(user_id: int, db: DbSession, user: CurrentUser) -> Response:
    await db.execute(delete(UserBlock).where(UserBlock.blocker_id == user.id, UserBlock.blocked_id == user_id))
    await db.commit()
    await _refresh_private_chat(db, user.id, user_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- invite links
class InviteOut(BaseModel):
    token: str
    uses: int
    created_at: datetime


class InvitePreview(BaseModel):
    chat_id: int
    type: str
    title: str
    avatar_url: str | None
    description: str
    members_count: int
    joined: bool


async def _admin_chat(db: DbSession, chat_id: int, user_id: int) -> Chat:
    from app.services.rights import require_right

    chat, _ = await require_right(db, chat_id, user_id, "invite_users")
    return chat


@router.get("/chats/{chat_id}/invites", response_model=list[InviteOut])
async def list_invites(chat_id: int, db: DbSession, user: CurrentUser) -> list[InviteOut]:
    await _admin_chat(db, chat_id, user.id)
    res = await db.execute(
        select(ChatInvite).where(ChatInvite.chat_id == chat_id, ChatInvite.revoked.is_(False)).order_by(ChatInvite.id)
    )
    return [InviteOut(token=i.token, uses=i.uses, created_at=i.created_at) for i in res.scalars().all()]


@router.post("/chats/{chat_id}/invites", response_model=InviteOut, status_code=status.HTTP_201_CREATED)
async def create_invite(chat_id: int, db: DbSession, user: CurrentUser) -> InviteOut:
    await _admin_chat(db, chat_id, user.id)
    invite = ChatInvite(chat_id=chat_id, token=secrets.token_urlsafe(12), created_by_id=user.id)
    db.add(invite)
    await db.commit()
    return InviteOut(token=invite.token, uses=0, created_at=invite.created_at)


@router.delete("/chats/{chat_id}/invites/{token}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_invite(chat_id: int, token: str, db: DbSession, user: CurrentUser) -> Response:
    await _admin_chat(db, chat_id, user.id)
    res = await db.execute(select(ChatInvite).where(ChatInvite.chat_id == chat_id, ChatInvite.token == token))
    invite = res.scalar_one_or_none()
    if invite is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Link not found")
    invite.revoked = True
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _valid_invite(db: DbSession, token: str) -> tuple[ChatInvite, Chat]:
    res = await db.execute(select(ChatInvite).where(ChatInvite.token == token, ChatInvite.revoked.is_(False)))
    invite = res.scalar_one_or_none()
    chat = await db.get(Chat, invite.chat_id) if invite else None
    if invite is None or chat is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This invite link is invalid or has expired")
    return invite, chat


@router.get("/invites/{token}", response_model=InvitePreview)
async def invite_preview(token: str, db: DbSession, user: CurrentUser) -> InvitePreview:
    _, chat = await _valid_invite(db, token)
    count = (await db.execute(select(func.count()).select_from(ChatMember).where(ChatMember.chat_id == chat.id))).scalar_one()
    joined = await chat_service.get_membership(db, chat.id, user.id) is not None
    return InvitePreview(
        chat_id=chat.id, type=chat.type, title=chat.title or "", avatar_url=chat.avatar_url,
        description=chat.description or "", members_count=int(count), joined=joined,
    )


@router.post("/invites/{token}/join", response_model=ChatOut)
async def join_by_invite(token: str, db: DbSession, user: CurrentUser) -> ChatOut:
    invite, chat = await _valid_invite(db, token)
    if await chat_service.get_membership(db, chat.id, user.id) is None:
        from app.routers.chats import ensure_not_banned

        await ensure_not_banned(db, chat.id, user.id)
        db.add(ChatMember(chat_id=chat.id, user_id=user.id, role=MemberRole.MEMBER.value))
        invite.uses += 1
        await db.commit()
        await chat_service.broadcast_chat(db, chat.id, "chat_created", [user.id])
        if chat.type == ChatType.CHANNEL:
            admins = await db.execute(
                select(ChatMember.user_id).where(ChatMember.chat_id == chat.id, ChatMember.role == MemberRole.ADMIN.value)
            )
            await chat_service.broadcast_chat(db, chat.id, "chat_updated", list(admins.scalars().all()))
        else:
            await chat_service.broadcast_chat(db, chat.id, "chat_updated")
    return await chat_service.build_chat_out(db, chat.id, user.id)


# ---------------------------------------------------------------- scheduled messages
class ScheduledIn(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_LENGTH)
    send_at: datetime
    reply_to_id: int | None = None
    silent: bool = False

    @field_validator("text")
    @classmethod
    def not_blank(cls, v: str) -> str:
        v = v.strip("\n\r ")
        if not v:
            raise ValueError("Message cannot be empty")
        return v

    @field_validator("send_at")
    @classmethod
    def aware(cls, v: datetime) -> datetime:
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)


class ScheduledOut(BaseModel):
    id: int
    chat_id: int
    text: str
    send_at: datetime
    silent: bool


def _sched_out(s: ScheduledMessage) -> ScheduledOut:
    return ScheduledOut(id=s.id, chat_id=s.chat_id, text=s.text, send_at=s.send_at, silent=s.silent)


@router.get("/chats/{chat_id}/scheduled", response_model=list[ScheduledOut])
async def list_scheduled(chat_id: int, db: DbSession, user: CurrentUser) -> list[ScheduledOut]:
    await chat_service.require_member(db, chat_id, user.id)
    res = await db.execute(
        select(ScheduledMessage)
        .where(ScheduledMessage.chat_id == chat_id, ScheduledMessage.sender_id == user.id)
        .order_by(ScheduledMessage.send_at)
    )
    return [_sched_out(s) for s in res.scalars().all()]


@router.post("/chats/{chat_id}/scheduled", response_model=ScheduledOut, status_code=status.HTTP_201_CREATED)
async def schedule_message(chat_id: int, data: ScheduledIn, db: DbSession, user: CurrentUser) -> ScheduledOut:
    _, membership = await chat_service.require_member(db, chat_id, user.id)
    await message_service.ensure_can_post(db, chat_id, membership)
    if data.send_at <= utcnow() + timedelta(seconds=10):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose a time in the future")
    if data.send_at > utcnow() + timedelta(days=365):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You can schedule up to a year ahead")
    s = ScheduledMessage(
        chat_id=chat_id, sender_id=user.id, text=data.text, reply_to_id=data.reply_to_id, silent=data.silent, send_at=data.send_at
    )
    db.add(s)
    await db.commit()
    await manager.send_to_user(user.id, "scheduled_changed", {"chat_id": chat_id})
    return _sched_out(s)


async def _own_scheduled(db: DbSession, sid: int, user_id: int) -> ScheduledMessage:
    s = await db.get(ScheduledMessage, sid)
    if s is None or s.sender_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scheduled message not found")
    return s


@router.delete("/scheduled/{sid}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_scheduled(sid: int, db: DbSession, user: CurrentUser) -> Response:
    s = await _own_scheduled(db, sid, user.id)
    chat_id = s.chat_id
    await db.delete(s)
    await db.commit()
    await manager.send_to_user(user.id, "scheduled_changed", {"chat_id": chat_id})
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/scheduled/{sid}/send", status_code=status.HTTP_204_NO_CONTENT)
async def send_scheduled_now(sid: int, db: DbSession, user: CurrentUser) -> Response:
    s = await _own_scheduled(db, sid, user.id)
    await _deliver(db, s)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _deliver(db, s: ScheduledMessage) -> None:
    chat_id, sender_id = s.chat_id, s.sender_id
    await db.delete(s)
    await db.commit()
    sender = await db.get(User, sender_id)
    membership = await chat_service.get_membership(db, chat_id, sender_id)
    if sender is not None and membership is not None:
        try:
            await message_service.create_message(
                db, chat_id=chat_id, sender=sender, membership=membership, text=s.text,
                reply_to_id=s.reply_to_id, silent=s.silent,
            )
        except HTTPException as e:  # blocked, lost admin rights, reply deleted...
            log.info("Scheduled message %s dropped: %s", s.id, e.detail)
    await manager.send_to_user(sender_id, "scheduled_changed", {"chat_id": chat_id})


async def deliver_due(db) -> int:
    res = await db.execute(select(ScheduledMessage).where(ScheduledMessage.send_at <= utcnow()).order_by(ScheduledMessage.send_at))
    due = list(res.scalars().all())
    for s in due:
        await _deliver(db, s)
    return len(due)


async def scheduler_loop(interval: float = 5) -> None:
    while True:
        try:
            async with SessionLocal() as db:
                await deliver_due(db)
                await message_service.delete_expired(db)
        except Exception:  # pragma: no cover
            log.exception("Scheduled message delivery failed")
        await asyncio.sleep(interval)
