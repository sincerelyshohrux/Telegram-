"""Account: change phone number, delete the account, export your data."""

import json
import logging
import os
import re
import tempfile
import zipfile
from datetime import UTC, datetime

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.core.deps import CurrentUser, DbSession
from app.core.security import verify_password
from app.models import (
    Bot,
    Chat,
    ChatMember,
    ChatType,
    Contact,
    MemberRole,
    Message,
    User,
)
from app.schemas import SendCodeResponse, UserOut
from app.schemas.auth import normalize_phone
from app.services import auth_service
from app.services.serializers import user_out
from app.services.storage import get_storage, key_from_url
from app.websocket.manager import manager

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/account", tags=["account"])

EXPORT_MEDIA_LIMIT = 500 * 1024 * 1024


class PhoneIn(BaseModel):
    phone: str

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        return normalize_phone(v)


class PhoneChange(PhoneIn):
    code: str = Field(min_length=4, max_length=8)


class DeleteAccount(BaseModel):
    confirm: str  # must be "DELETE"
    password: str | None = None


async def _phone_free(db, phone: str, me: User) -> None:
    if phone == me.phone:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This is already your number")
    if await auth_service.get_user_by_phone(db, phone) is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This number is already used by another account")


@router.post("/phone/send-code", response_model=SendCodeResponse)
async def send_phone_code(data: PhoneIn, db: DbSession, user: CurrentUser) -> SendCodeResponse:
    """Step 1 of changing your number: a code goes to the new number."""
    await _phone_free(db, data.phone, user)
    return await auth_service.send_login_code(db, data.phone)


@router.post("/phone", response_model=UserOut)
async def change_phone(data: PhoneChange, db: DbSession, user: CurrentUser) -> UserOut:
    """Step 2: confirm the code; the account moves to the new number."""
    await _phone_free(db, data.phone, user)
    await auth_service.verify_login_code(db, data.phone, data.code)
    old = user.phone
    user.phone = data.phone
    await db.commit()
    log.info("user %s changed phone %s -> %s", user.id, old[-4:], data.phone[-4:])
    return user_out(user, include_phone=True)


@router.post("/delete", status_code=status.HTTP_204_NO_CONTENT)
async def delete_account(data: DeleteAccount, db: DbSession, user: CurrentUser) -> None:
    """Delete the account for good. Messages stay in chats as from "Deleted account"."""
    if data.confirm != "DELETE":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail='Type DELETE to confirm')
    if user.password_hash and (not data.password or not verify_password(data.password, user.password_hash)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Wrong password")
    # Groups and channels where this user was the last admin get a new admin (the longest member)
    res = await db.execute(select(ChatMember).where(ChatMember.user_id == user.id, ChatMember.role == MemberRole.ADMIN))
    for m in res.scalars().all():
        others = (await db.execute(
            select(ChatMember).where(ChatMember.chat_id == m.chat_id, ChatMember.user_id != user.id).order_by(ChatMember.joined_at)
        )).scalars().all()
        if others and not any(o.role == MemberRole.ADMIN for o in others):
            others[0].role = MemberRole.ADMIN.value
            others[0].admin_rights = None
    # Bots the user created go with them
    bot_ids = (await db.execute(select(Bot.user_id).where(Bot.owner_id == user.id))).scalars().all()
    for bid in bot_ids:
        bot_user = await db.get(User, bid)
        if bot_user is not None:
            await db.delete(bot_user)
    avatar_key = key_from_url(user.avatar_url)
    uid = user.id
    await db.delete(user)
    await db.commit()
    if avatar_key:
        await get_storage().delete(avatar_key)
    for sid in set(manager._connections.get(uid, {}).values()):
        await manager.close_session(uid, sid)
    log.info("account %s deleted", uid)


# --------------------------------------------------------------------------- export
def _slug(text: str) -> str:
    return (re.sub(r"[^\w-]+", "_", text, flags=re.UNICODE).strip("_") or "chat")[:40]


def _iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None


@router.get("/export")
async def export_data(
    db: DbSession, user: CurrentUser, background: BackgroundTasks, media: bool = Query(default=False),
) -> FileResponse:
    """Everything you can see, as a ZIP: profile, contacts and every chat's messages (JSON),
    optionally with the media files (up to 500 MB)."""
    fd, path = tempfile.mkstemp(prefix="chatgram-export-", suffix=".zip")
    os.close(fd)
    storage = get_storage()
    media_bytes = 0
    skipped_media = 0
    try:
        with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            me = user_out(user, include_phone=True).model_dump(mode="json")
            zf.writestr("profile.json", json.dumps(me, ensure_ascii=False, indent=2))
            contacts = (await db.execute(
                select(Contact).options(selectinload(Contact.user)).where(Contact.owner_id == user.id)
            )).scalars().all()
            zf.writestr("contacts.json", json.dumps([
                {"user_id": c.user_id, "name": c.display_name, "username": c.user.username if c.user else None,
                 "phone": c.user.phone if c.user else None, "note": c.note}
                for c in contacts
            ], ensure_ascii=False, indent=2))
            chats = (await db.execute(
                select(Chat).join(ChatMember, ChatMember.chat_id == Chat.id).where(ChatMember.user_id == user.id).order_by(Chat.id)
            )).scalars().all()
            index = []
            for chat in chats:
                title = chat.title
                if chat.type in (ChatType.PRIVATE, ChatType.SECRET):
                    peer = (await db.execute(
                        select(User).join(ChatMember, ChatMember.user_id == User.id)
                        .where(ChatMember.chat_id == chat.id, User.id != user.id)
                    )).scalars().first()
                    title = peer.display_name if peer else ("Saved Messages" if chat.is_saved else "Deleted account")
                msgs = (await db.execute(
                    select(Message).options(selectinload(Message.sender))
                    .where(Message.chat_id == chat.id, Message.deleted.is_(False)).order_by(Message.id)
                )).scalars().all()
                out = []
                for m in msgs:
                    item = {
                        "id": m.id, "date": _iso(m.created_at), "edited": _iso(m.edited_at),
                        "from": m.sender.display_name if m.sender else None, "from_id": m.sender_id,
                        "text": m.text,
                    }
                    if m.reply_to_id:
                        item["reply_to"] = m.reply_to_id
                    if m.forward_from_name:
                        item["forwarded_from"] = m.forward_from_name
                    if m.location:
                        item["location"] = json.loads(m.location)
                    if m.contact:
                        item["contact"] = json.loads(m.contact)
                    if m.service:
                        item["service"] = m.service
                    if m.encrypted:
                        item["encrypted"] = True  # secret chat: only the two devices hold the key
                    if m.file_url:
                        item["file"] = {"type": m.file_type, "name": m.file_name, "size": m.file_size, "url": m.file_url}
                        key = m.file_key or key_from_url(m.file_url)
                        local = storage.open_path(key) if (media and key) else None
                        if local is not None and local.exists():
                            size = local.stat().st_size
                            if media_bytes + size <= EXPORT_MEDIA_LIMIT:
                                arc = f"chats/{chat.id}/media/{m.id}_{_slug(m.file_name or 'file')}{local.suffix}"
                                zf.write(local, arc)
                                item["file"]["path"] = arc
                                media_bytes += size
                            else:
                                skipped_media += 1
                    out.append(item)
                name = f"chats/{chat.id}_{_slug(title or 'chat')}.json"
                zf.writestr(name, json.dumps({
                    "id": chat.id, "type": chat.type, "title": title, "messages": out,
                }, ensure_ascii=False, indent=2))
                index.append({"id": chat.id, "type": chat.type, "title": title, "messages": len(out), "file": name})
            zf.writestr("chats.json", json.dumps(index, ensure_ascii=False, indent=2))
            zf.writestr("README.txt", (
                f"Chatgram data export for {user.display_name} ({_iso(datetime.now(UTC))})\n\n"
                "profile.json   your profile\ncontacts.json  your contacts\n"
                "chats.json     list of chats; each chat's messages are in chats/<id>_<name>.json\n"
                + (f"\n{skipped_media} media files were skipped (500 MB limit).\n" if skipped_media else "")
            ))
    except BaseException:
        os.unlink(path)
        raise
    background.add_task(os.unlink, path)
    stamp = datetime.now(UTC).strftime("%Y-%m-%d")
    return FileResponse(path, media_type="application/zip", filename=f"chatgram-export-{stamp}.zip")
