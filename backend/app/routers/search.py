"""Search across all your chats, and a chat's shared media / files / links."""

from typing import Literal

from fastapi import APIRouter, Query
from sqlalchemy import or_, select

from app.core.deps import CurrentUser, DbSession
from app.models import ChatMember, Message
from app.schemas.message import MessageOut
from app.services import chat_service
from app.services.message_service import _escape_like, message_load_options
from app.services.serializers import message_out

router = APIRouter(prefix="/api", tags=["search"])

SharedKind = Literal["media", "files", "links", "voice", "music"]


@router.get("/search/messages", response_model=list[MessageOut])
async def search_all(
    db: DbSession,
    user: CurrentUser,
    q: str = Query(min_length=1, max_length=100),
    before_id: int | None = Query(default=None, ge=1),
    limit: int = Query(default=30, ge=1, le=100),
) -> list[MessageOut]:
    term = q.strip()
    if not term:
        return []
    pattern = f"%{_escape_like(term)}%"
    my_chats = select(ChatMember.chat_id).where(ChatMember.user_id == user.id)
    stmt = (
        select(Message)
        .options(*message_load_options())
        .where(
            Message.chat_id.in_(my_chats),
            Message.deleted.is_(False),
            or_(Message.text.ilike(pattern, escape="\\"), Message.file_name.ilike(pattern, escape="\\")),
        )
    )
    if before_id:
        stmt = stmt.where(Message.id < before_id)
    res = await db.execute(stmt.order_by(Message.id.desc()).limit(limit))
    return [message_out(m) for m in res.scalars().all()]


@router.get("/chats/{chat_id}/shared", response_model=list[MessageOut])
async def shared(
    chat_id: int,
    db: DbSession,
    user: CurrentUser,
    kind: SharedKind = Query(default="media"),
    before_id: int | None = Query(default=None, ge=1),
    limit: int = Query(default=60, ge=1, le=200),
) -> list[MessageOut]:
    chat, _ = await chat_service.require_member(db, chat_id, user.id)
    if chat.type == "secret":
        return []  # the server can't tell what an encrypted blob is; the client lists them itself
    stmt = select(Message).options(*message_load_options()).where(Message.chat_id == chat_id, Message.deleted.is_(False))
    if kind == "media":
        stmt = stmt.where(Message.file_type.in_(["image", "video"]))
    elif kind == "files":
        stmt = stmt.where(Message.file_type == "file")
    elif kind == "voice":
        stmt = stmt.where(Message.file_type == "voice")
    elif kind == "music":
        stmt = stmt.where(Message.file_type == "audio")
    else:
        stmt = stmt.where(or_(Message.text.ilike("%http://%"), Message.text.ilike("%https://%")))
    if before_id:
        stmt = stmt.where(Message.id < before_id)
    res = await db.execute(stmt.order_by(Message.id.desc()).limit(limit))
    return [message_out(m) for m in res.scalars().all()]
