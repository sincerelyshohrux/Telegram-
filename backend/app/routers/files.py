import secrets
from urllib.parse import quote

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select

from app.config import settings
from app.core.deps import CurrentUser, DbSession, current_session_id
from app.models import Message
from app.schemas import MessageOut
from app.schemas.message import MAX_TEXT_LENGTH
from app.services import chat_service, message_service
from app.services.storage import get_storage

router = APIRouter(prefix="/api", tags=["files"])


@router.post(
    "/chats/{chat_id}/files", response_model=MessageOut, status_code=status.HTTP_201_CREATED
)
async def send_file(
    chat_id: int,
    db: DbSession,
    user: CurrentUser,
    request: Request,
    file: UploadFile = File(..., description=f"Image or file, up to {settings.MAX_UPLOAD_SIZE_MB} MB"),
    text: str = Form(default="", max_length=MAX_TEXT_LENGTH),
    reply_to_id: int | None = Form(default=None),
    voice: bool = Form(default=False, description="Recorded voice message"),
    duration: int = Form(default=0, ge=0, le=3600, description="Voice/video message length in seconds"),
    video_note: bool = Form(default=False, description="Round video message (up to 60 s)"),
    topic_id: int | None = Form(default=None),
    thread_root_id: int | None = Form(default=None),
    encrypted: str | None = Form(default=None, max_length=200_000, description="Secret chats: encrypted file details"),
) -> MessageOut:
    """Upload an image/file and send it as a message (with an optional caption)."""
    chat, membership = await chat_service.require_member(db, chat_id, user.id)
    if chat.type == "secret":
        from app.routers.secret import require_secret_device

        await require_secret_device(db, chat, user.id, current_session_id(request))
        if not encrypted or text:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Secret chats only take encrypted files")
    elif encrypted:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only secret chats take encrypted files")
    storage = get_storage()
    stored = await storage.save(file, "files", settings.max_upload_bytes)
    if encrypted:
        # the server only sees an opaque blob: name and type live inside the encrypted details
        stored.original_name, stored.kind, stored.is_image = "encrypted", "file", False
    if video_note and stored.kind != "video":
        await storage.delete(stored.key)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="A video message must be a video")
    try:
        return await message_service.create_message(
            db,
            chat_id=chat_id,
            sender=user,
            membership=membership,
            text=text.strip("\n\r "),
            reply_to_id=reply_to_id,
            stored=stored,
            voice_duration=duration if (voice or video_note) else None,
            video_note=video_note,
            topic_id=topic_id,
            thread_root_id=thread_root_id,
            encrypted=encrypted,
        )
    except BaseException:
        await storage.delete(stored.key)
        raise


MAX_ALBUM = 10


@router.post(
    "/chats/{chat_id}/album", response_model=list[MessageOut], status_code=status.HTTP_201_CREATED
)
async def send_album(
    chat_id: int,
    db: DbSession,
    user: CurrentUser,
    files: list[UploadFile] = File(..., description=f"2-{MAX_ALBUM} photos or videos"),
    text: str = Form(default="", max_length=MAX_TEXT_LENGTH),
    reply_to_id: int | None = Form(default=None),
    silent: bool = Form(default=False),
    topic_id: int | None = Form(default=None),
) -> list[MessageOut]:
    """Send photos/videos as one album. The caption goes with the first item, like Telegram."""
    if not 2 <= len(files) <= MAX_ALBUM:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"An album has 2 to {MAX_ALBUM} items")
    _, membership = await chat_service.require_member(db, chat_id, user.id)
    storage = get_storage()
    saved = []
    try:
        for f in files:
            stored = await storage.save(f, "files", settings.max_upload_bytes)
            saved.append(stored)
            if stored.kind not in ("image", "video"):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                    detail="Albums can only contain photos and videos")
    except BaseException:
        for st in saved:
            await storage.delete(st.key)
        raise
    album_id = secrets.token_hex(8)
    out: list[MessageOut] = []
    for i, stored in enumerate(saved):
        try:
            out.append(await message_service.create_message(
                db, chat_id=chat_id, sender=user, membership=membership,
                text=text.strip("\n\r ") if i == 0 else "",
                reply_to_id=reply_to_id if i == 0 else None,
                stored=stored, silent=silent or i > 0,  # one notification per album
                topic_id=topic_id, album_id=album_id,
            ))
        except BaseException:
            for st in saved[i:]:
                await storage.delete(st.key)
            raise
    return out


@router.get("/messages/{message_id}/download")
async def download_file(message_id: int, db: DbSession, user: CurrentUser) -> FileResponse:
    """Download a message attachment with its original file name (members only)."""
    res = await db.execute(select(Message).where(Message.id == message_id))
    msg = res.scalar_one_or_none()
    if msg is None or msg.deleted or not msg.file_key:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")
    await chat_service.require_member(db, msg.chat_id, user.id)
    path = get_storage().open_path(msg.file_key)
    if path is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found")
    name = msg.file_name or path.name
    return FileResponse(
        path,
        media_type="application/octet-stream",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"},
    )
