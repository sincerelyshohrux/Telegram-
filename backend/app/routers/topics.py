"""Forum topics in groups."""

from datetime import datetime

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select

from app.core.deps import CurrentUser, DbSession
from app.models import ChatMember, ForumTopic, MemberRole, Message
from app.services import chat_service
from app.websocket.manager import manager

router = APIRouter(prefix="/api", tags=["topics"])


class TopicIn(BaseModel):
    title: str = Field(min_length=1, max_length=128)
    icon: str = Field(default="", max_length=16)

    @field_validator("title")
    @classmethod
    def strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Enter a topic name")
        return v


class TopicPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=128)
    icon: str | None = Field(default=None, max_length=16)
    closed: bool | None = None


class TopicOut(BaseModel):
    id: int
    title: str
    icon: str
    closed: bool
    created_by_id: int | None
    messages_count: int
    last_message_at: datetime | None


async def _forum(db: DbSession, chat_id: int, user_id: int):
    chat, membership = await chat_service.require_member(db, chat_id, user_id)
    if not chat.forum:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Topics are off in this group")
    return chat, membership


async def _notify(db: DbSession, chat_id: int) -> None:
    res = await db.execute(select(ChatMember.user_id).where(ChatMember.chat_id == chat_id))
    await manager.send_to_users(set(res.scalars().all()), "topics_updated", {"chat_id": chat_id})


@router.get("/chats/{chat_id}/topics", response_model=list[TopicOut])
async def list_topics(chat_id: int, db: DbSession, user: CurrentUser) -> list[TopicOut]:
    await _forum(db, chat_id, user.id)
    res = await db.execute(select(ForumTopic).where(ForumTopic.chat_id == chat_id))
    topics = list(res.scalars().all())
    stats_res = await db.execute(
        select(Message.topic_id, func.count(Message.id), func.max(Message.created_at))
        .where(Message.chat_id == chat_id, Message.topic_id.is_not(None), Message.deleted.is_(False))
        .group_by(Message.topic_id)
    )
    stats = {tid: (cnt, last) for tid, cnt, last in stats_res.all()}
    out = [
        TopicOut(
            id=t.id, title=t.title, icon=t.icon, closed=t.closed, created_by_id=t.created_by_id,
            messages_count=stats.get(t.id, (0, None))[0], last_message_at=stats.get(t.id, (0, None))[1] or t.created_at,
        )
        for t in topics
    ]
    out.sort(key=lambda t: t.last_message_at or datetime.min, reverse=True)
    return out


@router.post("/chats/{chat_id}/topics", response_model=TopicOut, status_code=status.HTTP_201_CREATED)
async def create_topic(chat_id: int, data: TopicIn, db: DbSession, user: CurrentUser) -> TopicOut:
    await _forum(db, chat_id, user.id)
    topic = ForumTopic(chat_id=chat_id, title=data.title, icon=data.icon.strip(), created_by_id=user.id)
    db.add(topic)
    await db.commit()
    await _notify(db, chat_id)
    return TopicOut(id=topic.id, title=topic.title, icon=topic.icon, closed=False, created_by_id=user.id,
                    messages_count=0, last_message_at=topic.created_at)


async def _editable(db: DbSession, topic_id: int, user_id: int) -> ForumTopic:
    topic = await db.get(ForumTopic, topic_id)
    if topic is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Topic not found")
    _, membership = await _forum(db, topic.chat_id, user_id)
    if membership.role != MemberRole.ADMIN and topic.created_by_id != user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only admins and the topic creator can do this")
    return topic


@router.patch("/topics/{topic_id}", response_model=TopicOut)
async def edit_topic(topic_id: int, data: TopicPatch, db: DbSession, user: CurrentUser) -> TopicOut:
    topic = await _editable(db, topic_id, user.id)
    if data.title is not None and data.title.strip():
        topic.title = data.title.strip()
    if data.icon is not None:
        topic.icon = data.icon.strip()
    if data.closed is not None:
        topic.closed = data.closed
    await db.commit()
    await _notify(db, topic.chat_id)
    cnt = (await db.execute(select(func.count(Message.id)).where(Message.topic_id == topic.id))).scalar_one()
    return TopicOut(id=topic.id, title=topic.title, icon=topic.icon, closed=topic.closed, created_by_id=topic.created_by_id,
                    messages_count=int(cnt), last_message_at=None)


@router.delete("/topics/{topic_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_topic(topic_id: int, db: DbSession, user: CurrentUser) -> Response:
    topic = await _editable(db, topic_id, user.id)
    chat_id = topic.chat_id
    await db.execute(delete(Message).where(Message.topic_id == topic.id))
    await db.delete(topic)
    await db.commit()
    await _notify(db, chat_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
