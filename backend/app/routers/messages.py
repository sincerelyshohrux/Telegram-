import json
from datetime import timedelta

from fastapi import APIRouter, HTTPException, Query, Request, status
from pydantic import BaseModel, Field

from app.core.deps import CurrentUser, DbSession, current_session_id
from app.database import utcnow
from app.models import Sticker, User
from app.schemas import (
    ForwardRequest,
    MessageCreate,
    MessageOut,
    MessagePage,
    MessageUpdate,
    PinRequest,
    ReactionSet,
)
from app.services import chat_service, message_service

router = APIRouter(prefix="/api", tags=["messages"])


@router.get("/chats/{chat_id}/messages", response_model=MessagePage)
async def get_messages(
    chat_id: int,
    db: DbSession,
    user: CurrentUser,
    before_id: int | None = Query(default=None, ge=1, description="Load messages older than this id"),
    limit: int = Query(default=50, ge=1, le=100),
    topic_id: int | None = Query(default=None, ge=0, description="Forum groups: only this topic (0 = General)"),
    thread_root_id: int | None = Query(default=None, ge=1, description="Channel post: its comments"),
) -> MessagePage:
    await chat_service.require_member(db, chat_id, user.id)
    return await message_service.get_history(db, chat_id, before_id, limit, user.id, topic_id, thread_root_id)


@router.get("/chats/{chat_id}/messages/search", response_model=list[MessageOut])
async def search_messages(
    chat_id: int,
    db: DbSession,
    user: CurrentUser,
    q: str = Query(min_length=1, max_length=100),
    limit: int = Query(default=50, ge=1, le=100),
) -> list[MessageOut]:
    await chat_service.require_member(db, chat_id, user.id)
    if not q.strip():
        return []
    return await message_service.search_messages(db, chat_id, q, limit)


@router.post(
    "/chats/{chat_id}/messages", response_model=MessageOut, status_code=status.HTTP_201_CREATED
)
async def send_message(chat_id: int, data: MessageCreate, db: DbSession, user: CurrentUser, request: Request) -> MessageOut:
    chat, membership = await chat_service.require_member(db, chat_id, user.id)
    if chat.type == "secret":
        from app.routers.secret import require_secret_device

        await require_secret_device(db, chat, user.id, current_session_id(request))
        if not data.encrypted or data.text or data.sticker_id or data.location or data.contact_user_id:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Secret chats only take encrypted messages")
    elif data.encrypted:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only secret chats take encrypted messages")
    sticker = None
    if data.sticker_id is not None:
        sticker = await db.get(Sticker, data.sticker_id)
        if sticker is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sticker not found")
    location = contact = None
    if data.location is not None:
        loc = {"lat": round(data.location.lat, 6), "lng": round(data.location.lng, 6)}
        if data.location.live_period:
            loc["live_until"] = (utcnow() + timedelta(seconds=data.location.live_period)).isoformat()
            loc["updated_at"] = utcnow().isoformat()
        location = json.dumps(loc)
    elif data.contact_user_id is not None:
        person = await db.get(User, data.contact_user_id)
        if person is None or person.is_bot:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
        contact = json.dumps({"user_id": person.id, "name": person.display_name, "username": person.username,
                              "avatar_url": person.avatar_url})
    return await message_service.create_message(
        db,
        chat_id=chat_id,
        sender=user,
        membership=membership,
        text=data.text,
        reply_to_id=data.reply_to_id,
        sticker=sticker,
        silent=data.silent,
        topic_id=data.topic_id,
        thread_root_id=data.thread_root_id,
        location=location,
        contact=contact,
        encrypted=data.encrypted,
    )


@router.put("/messages/{message_id}/reaction", response_model=MessageOut)
async def react(message_id: int, data: ReactionSet, db: DbSession, user: CurrentUser) -> MessageOut:
    """Set your reaction (sending the same emoji again, or null, removes it)."""
    return await message_service.set_reaction(db, message_id, user, data.emoji)


@router.post("/messages/forward", response_model=list[MessageOut], status_code=status.HTTP_201_CREATED)
async def forward(data: ForwardRequest, db: DbSession, user: CurrentUser) -> list[MessageOut]:
    _, target = await chat_service.require_member(db, data.to_chat_id, user.id)
    return await message_service.forward_messages(db, user, data.message_ids, target)


@router.post("/chats/{chat_id}/pin", status_code=status.HTTP_204_NO_CONTENT)
async def pin(chat_id: int, data: PinRequest, db: DbSession, user: CurrentUser) -> None:
    chat, membership = await chat_service.require_member(db, chat_id, user.id)
    await message_service.set_pinned(db, chat, membership, data.message_id)
    await chat_service.broadcast_chat(db, chat_id, "chat_updated")


@router.patch("/messages/{message_id}", response_model=MessageOut)
async def edit_message(message_id: int, data: MessageUpdate, db: DbSession, user: CurrentUser) -> MessageOut:
    return await message_service.edit_message(db, message_id, user, data.text)


@router.delete("/messages/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_message(message_id: int, db: DbSession, user: CurrentUser) -> None:
    await message_service.delete_message(db, message_id, user)


class BulkDelete(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=100)


@router.post("/chats/{chat_id}/messages/delete")
async def delete_many(chat_id: int, data: BulkDelete, db: DbSession, user: CurrentUser) -> dict:
    """Delete selected messages. Messages you may not delete are skipped."""
    await chat_service.require_member(db, chat_id, user.id)
    deleted = await message_service.delete_messages(db, chat_id, data.ids, user)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can't delete these messages")
    return {"deleted": deleted}
