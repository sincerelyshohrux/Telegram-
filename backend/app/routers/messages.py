from fastapi import APIRouter, HTTPException, Query, status

from app.core.deps import CurrentUser, DbSession
from app.models import Sticker
from app.schemas import MessageCreate, MessageOut, MessagePage, MessageUpdate
from app.services import chat_service, message_service

router = APIRouter(prefix="/api", tags=["messages"])


@router.get("/chats/{chat_id}/messages", response_model=MessagePage)
async def get_messages(
    chat_id: int,
    db: DbSession,
    user: CurrentUser,
    before_id: int | None = Query(default=None, ge=1, description="Load messages older than this id"),
    limit: int = Query(default=50, ge=1, le=100),
) -> MessagePage:
    await chat_service.require_member(db, chat_id, user.id)
    return await message_service.get_history(db, chat_id, before_id, limit)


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
async def send_message(chat_id: int, data: MessageCreate, db: DbSession, user: CurrentUser) -> MessageOut:
    _, membership = await chat_service.require_member(db, chat_id, user.id)
    sticker = None
    if data.sticker_id is not None:
        sticker = await db.get(Sticker, data.sticker_id)
        if sticker is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sticker not found")
    return await message_service.create_message(
        db,
        chat_id=chat_id,
        sender=user,
        membership=membership,
        text=data.text,
        reply_to_id=data.reply_to_id,
        sticker=sticker,
    )


@router.patch("/messages/{message_id}", response_model=MessageOut)
async def edit_message(message_id: int, data: MessageUpdate, db: DbSession, user: CurrentUser) -> MessageOut:
    return await message_service.edit_message(db, message_id, user, data.text)


@router.delete("/messages/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_message(message_id: int, db: DbSession, user: CurrentUser) -> None:
    await message_service.delete_message(db, message_id, user)
