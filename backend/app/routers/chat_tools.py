"""Drafts synced between devices, the auto-delete timer, live locations and GIFs."""

import io
import json
import logging
from datetime import datetime, timezone
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from starlette.datastructures import Headers, UploadFile

from app.config import settings
from app.core.deps import CurrentUser, DbSession
from app.database import utcnow
from app.models import ChatType, FileType, Message, SavedGif
from app.schemas import MessageOut
from app.schemas.message import MAX_TEXT_LENGTH
from app.services import chat_service, message_service
from app.services.serializers import message_out
from app.services.storage import StoredFile, get_storage, key_from_url
from app.websocket.manager import manager

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api", tags=["chat tools"])

TTL_CHOICES = (0, 86400, 7 * 86400, 30 * 86400)
GIF_MAX_BYTES = 8 * 1024 * 1024
TENOR_MEDIA_HOSTS = ("media.tenor.com", "media1.tenor.com", "c.tenor.com")


# --------------------------------------------------------------------------- drafts
class DraftIn(BaseModel):
    text: str = Field(default="", max_length=MAX_TEXT_LENGTH)


@router.put("/chats/{chat_id}/draft", status_code=status.HTTP_204_NO_CONTENT)
async def save_draft(chat_id: int, data: DraftIn, db: DbSession, user: CurrentUser) -> None:
    """Save what you were typing; your other devices show it as "Draft: ..."."""
    _, membership = await chat_service.require_member(db, chat_id, user.id)
    text = data.text if data.text.strip() else None
    if text == membership.draft_text:
        return
    membership.draft_text = text
    membership.draft_updated_at = utcnow()
    await db.commit()
    draft = {"text": text, "updated_at": membership.draft_updated_at} if text else None
    await manager.send_to_user(user.id, "draft_updated", {"chat_id": chat_id, "draft": draft})


# --------------------------------------------------------------------------- auto-delete
class TtlIn(BaseModel):
    seconds: int = Field(ge=0)


def ttl_label(seconds: int) -> str:
    return {86400: "1 day", 7 * 86400: "1 week", 30 * 86400: "1 month"}.get(seconds, f"{seconds} seconds")


@router.post("/chats/{chat_id}/ttl", response_model=MessageOut)
async def set_ttl(chat_id: int, data: TtlIn, db: DbSession, user: CurrentUser) -> MessageOut:
    """Auto-delete new messages after 1 day / 1 week / 1 month (0 turns it off)."""
    if data.seconds not in TTL_CHOICES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose 1 day, 1 week, 1 month or off")
    chat, membership = await chat_service.require_member(db, chat_id, user.id)
    if chat.type not in (ChatType.PRIVATE, ChatType.SECRET):
        from app.services.rights import require_right

        await require_right(db, chat_id, user.id, "change_info")
    if (chat.ttl_seconds or 0) == data.seconds:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Already set")
    chat.ttl_seconds = data.seconds or None
    await db.commit()
    out = await message_service.create_message(
        db, chat_id=chat_id, sender=user, membership=membership, text="", silent=True, service=f"ttl:{data.seconds}",
    )
    await chat_service.broadcast_chat(db, chat_id, "chat_updated")
    return out


# --------------------------------------------------------------------------- live location
class LocationUpdate(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    heading: float | None = Field(default=None, ge=0, le=360)


def _live_until(loc: dict) -> datetime | None:
    raw = loc.get("live_until")
    if not raw:
        return None
    dt = datetime.fromisoformat(raw)
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


async def _own_live(db, message_id: int, user_id: int) -> tuple[Message, dict]:
    msg = await message_service.load_message(db, message_id)
    if msg is None or msg.deleted or not msg.location:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Location not found")
    if msg.sender_id != user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not your location")
    loc = json.loads(msg.location)
    until = _live_until(loc)
    if until is None or until <= datetime.now(timezone.utc):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Live location has ended")
    return msg, loc


async def _broadcast_location(db, msg: Message, loc: dict) -> MessageOut:
    msg.location = json.dumps(loc)
    await db.commit()
    loaded = await message_service.load_message(db, msg.id)
    out = message_out(loaded)
    await manager.send_to_users(await chat_service.member_ids(db, msg.chat_id), "message_edited", {"message": out})
    return out


@router.patch("/messages/{message_id}/location", response_model=MessageOut)
async def update_live_location(message_id: int, data: LocationUpdate, db: DbSession, user: CurrentUser) -> MessageOut:
    msg, loc = await _own_live(db, message_id, user.id)
    loc.update(lat=round(data.lat, 6), lng=round(data.lng, 6), updated_at=utcnow().isoformat())
    if data.heading is not None:
        loc["heading"] = round(data.heading)
    return await _broadcast_location(db, msg, loc)


@router.post("/messages/{message_id}/location/stop", response_model=MessageOut)
async def stop_live_location(message_id: int, db: DbSession, user: CurrentUser) -> MessageOut:
    msg, loc = await _own_live(db, message_id, user.id)
    loc["live_until"] = utcnow().isoformat()
    return await _broadcast_location(db, msg, loc)


# --------------------------------------------------------------------------- GIFs
class GifOut(BaseModel):
    id: int | None = None
    url: str
    preview_url: str | None = None
    width: int | None = None
    height: int | None = None


class SaveGifIn(BaseModel):
    message_id: int


class SendGifIn(BaseModel):
    saved_gif_id: int | None = None
    tenor_url: str | None = Field(default=None, max_length=512)
    reply_to_id: int | None = None
    text: str = Field(default="", max_length=MAX_TEXT_LENGTH)


def _is_gif_message(m: Message) -> bool:
    return bool(m.file_url) and (m.file_type == FileType.GIF or (m.file_type == "image" and (m.file_name or "").lower().endswith(".gif")))


@router.get("/gifs/saved", response_model=list[GifOut])
async def saved_gifs(db: DbSession, user: CurrentUser) -> list[GifOut]:
    res = await db.execute(select(SavedGif).where(SavedGif.user_id == user.id).order_by(SavedGif.id.desc()).limit(200))
    return [GifOut(id=g.id, url=g.file_url, width=g.width, height=g.height) for g in res.scalars().all()]


@router.post("/gifs/saved", response_model=GifOut, status_code=status.HTTP_201_CREATED)
async def save_gif(data: SaveGifIn, db: DbSession, user: CurrentUser) -> GifOut:
    msg = await message_service.load_message(db, data.message_id)
    if msg is None or msg.deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    await chat_service.require_member(db, msg.chat_id, user.id)
    if not _is_gif_message(msg):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only GIFs can be saved")
    existing = await db.scalar(select(SavedGif).where(SavedGif.user_id == user.id, SavedGif.file_url == msg.file_url))
    if existing is None:
        existing = SavedGif(user_id=user.id, file_url=msg.file_url, file_key=msg.file_key or key_from_url(msg.file_url))
        db.add(existing)
        await db.commit()
    return GifOut(id=existing.id, url=existing.file_url)


@router.delete("/gifs/saved/{gif_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unsave_gif(gif_id: int, db: DbSession, user: CurrentUser) -> None:
    gif = await db.get(SavedGif, gif_id)
    if gif is None or gif.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="GIF not found")
    key = gif.file_key
    await db.delete(gif)
    await db.commit()
    if key:
        # The last reference to the file? (no message and no other saved GIF uses it)
        in_messages = await db.scalar(select(Message.id).where(Message.file_key == key).limit(1))
        in_saved = await db.scalar(select(SavedGif.id).where(SavedGif.file_key == key).limit(1))
        if in_messages is None and in_saved is None:
            await get_storage().delete(key)


@router.get("/gifs/search", response_model=list[GifOut])
async def search_gifs(user: CurrentUser, q: str = Query(min_length=1, max_length=64)) -> list[GifOut]:
    """GIF search through Tenor (needs TENOR_API_KEY)."""
    if not settings.TENOR_API_KEY:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="GIF search isn't set up on this server")
    params = {"q": q, "key": settings.TENOR_API_KEY, "client_key": "chatgram", "limit": 30,
              "media_filter": "mp4,tinygif", "contentfilter": "medium"}
    try:
        async with httpx.AsyncClient(timeout=8) as client:
            r = await client.get("https://tenor.googleapis.com/v2/search", params=params)
            r.raise_for_status()
            results = r.json().get("results", [])
    except (httpx.HTTPError, ValueError) as e:
        log.info("tenor search failed: %s", type(e).__name__)
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="GIF search is unavailable") from e
    out = []
    for item in results:
        media = item.get("media_formats", {})
        mp4 = media.get("mp4") or {}
        tiny = media.get("tinygif") or {}
        if mp4.get("url"):
            dims = mp4.get("dims") or [None, None]
            out.append(GifOut(url=mp4["url"], preview_url=tiny.get("url"), width=dims[0], height=dims[1]))
    return out


async def _download_tenor(url: str) -> UploadFile:
    parts = urlsplit(url)
    if parts.scheme != "https" or (parts.hostname or "").lower() not in TENOR_MEDIA_HOSTS or not parts.path.endswith(".mp4"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only Tenor GIFs can be sent this way")
    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=False) as client, client.stream("GET", url) as r:
            r.raise_for_status()
            buf = io.BytesIO()
            async for chunk in r.aiter_bytes():
                buf.write(chunk)
                if buf.tell() > GIF_MAX_BYTES:
                    raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="GIF is too large")
    except httpx.HTTPError as e:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Could not download the GIF") from e
    buf.seek(0)
    return UploadFile(file=buf, filename="gif.mp4", headers=Headers({"content-type": "video/mp4"}))


@router.post("/chats/{chat_id}/gif", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
async def send_gif(chat_id: int, data: SendGifIn, db: DbSession, user: CurrentUser) -> MessageOut:
    _, membership = await chat_service.require_member(db, chat_id, user.id)
    if data.saved_gif_id is not None:
        gif = await db.get(SavedGif, data.saved_gif_id)
        if gif is None or gif.user_id != user.id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="GIF not found")
        # The message shares the saved file, like a forwarded copy does
        shared = StoredFile(key=gif.file_key or "", url=gif.file_url, size=0, original_name="GIF",
                            content_type="video/mp4", is_image=False, kind="video")
        return await message_service.create_message(
            db, chat_id=chat_id, sender=user, membership=membership, text=data.text, reply_to_id=data.reply_to_id,
            stored=shared, file_type_override=FileType.GIF.value,
        )
    if data.tenor_url:
        upload = await _download_tenor(data.tenor_url)
        stored = await get_storage().save(upload, "files", GIF_MAX_BYTES)
        try:
            return await message_service.create_message(
                db, chat_id=chat_id, sender=user, membership=membership, text=data.text, reply_to_id=data.reply_to_id,
                stored=stored, file_type_override=FileType.GIF.value,
            )
        except BaseException:
            await get_storage().delete(stored.key)
            raise
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Pick a GIF")
