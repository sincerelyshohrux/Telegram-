"""Media index used by the client's Storage Usage page (what may be cached on the device)."""

from datetime import datetime

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import select

from app.core.deps import CurrentUser, DbSession
from app.models import Chat, ChatMember, Message

router = APIRouter(prefix="/api/storage", tags=["storage"])


class MediaItem(BaseModel):
    url: str
    size: int
    kind: str  # image | video | audio | voice | file
    chat_id: int
    chat_type: str
    name: str | None
    created_at: datetime


@router.get("/media", response_model=list[MediaItem])
async def my_media(db: DbSession, user: CurrentUser, limit: int = Query(default=5000, ge=1, le=20000)) -> list[MediaItem]:
    """Files in the chats you are a member of, newest first."""
    my_chats = select(ChatMember.chat_id).where(ChatMember.user_id == user.id)
    res = await db.execute(
        select(Message.file_url, Message.file_size, Message.file_type, Message.chat_id, Chat.type, Message.file_name, Message.created_at)
        .join(Chat, Chat.id == Message.chat_id)
        .where(
            Message.chat_id.in_(my_chats),
            Message.deleted.is_(False),
            Message.file_url.is_not(None),
            Message.file_key.is_not(None),
        )
        .order_by(Message.id.desc())
        .limit(limit)
    )
    seen: set[str] = set()
    items: list[MediaItem] = []
    for url, size, kind, chat_id, chat_type, name, created in res.all():
        if url in seen:  # forwarded copies share the same file
            continue
        seen.add(url)
        items.append(
            MediaItem(url=url, size=size or 0, kind=kind or "file", chat_id=chat_id, chat_type=chat_type, name=name, created_at=created)
        )
    return items
