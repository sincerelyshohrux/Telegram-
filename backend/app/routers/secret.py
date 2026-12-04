"""Secret chats: end-to-end encrypted, between one device of each person.

The server only relays: it stores device public keys and opaque ciphertext. Each browser
keeps its private key (non-extractable WebCrypto key) and derives the chat key itself.
"""

import base64

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select

from app.core.deps import CurrentUser, DbSession, current_session_id
from app.models import Chat, ChatMember, ChatType, MemberRole, SecretKey, User
from app.schemas import ChatOut
from app.services import chat_service
from app.services.blocks import block_state
from app.services.storage import get_storage
from app.websocket.manager import manager

router = APIRouter(prefix="/api/secret", tags=["secret chats"])


class KeyIn(BaseModel):
    public_key: str = Field(min_length=80, max_length=120)

    @field_validator("public_key")
    @classmethod
    def _p256(cls, v: str) -> str:
        try:
            raw = base64.b64decode(v, validate=True)
        except ValueError as e:
            raise ValueError("public_key must be base64") from e
        if len(raw) != 65 or raw[0] != 4:
            raise ValueError("public_key must be an uncompressed P-256 point")
        return v


class KeyOut(BaseModel):
    id: int


class SecretCreate(BaseModel):
    user_id: int
    key_id: int


class SecretAccept(BaseModel):
    key_id: int


async def _my_key(db, user_id: int, key_id: int, session_id: str) -> SecretKey:
    key = await db.get(SecretKey, key_id)
    if key is None or key.user_id != user_id or key.session_id != session_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Register this device's key first")
    return key


@router.post("/keys", response_model=KeyOut)
async def register_key(data: KeyIn, request: Request, db: DbSession, user: CurrentUser) -> KeyOut:
    """Register (or re-register after a new login) this browser's public key."""
    session_id = current_session_id(request)
    key = (await db.execute(
        select(SecretKey).where(SecretKey.user_id == user.id, SecretKey.public_key == data.public_key)
    )).scalar_one_or_none()
    if key is None:
        key = SecretKey(user_id=user.id, session_id=session_id, public_key=data.public_key)
        db.add(key)
    else:
        key.session_id = session_id
    await db.commit()
    return KeyOut(id=key.id)


@router.post("/chats", response_model=ChatOut, status_code=status.HTTP_201_CREATED)
async def start_secret_chat(data: SecretCreate, request: Request, db: DbSession, user: CurrentUser) -> ChatOut:
    key = await _my_key(db, user.id, data.key_id, current_session_id(request))
    peer = await db.get(User, data.user_id)
    if peer is None or peer.id == user.id or peer.is_bot:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Secret chats are with another person")
    i_blocked, they_blocked = await block_state(db, user.id, peer.id)
    if i_blocked or they_blocked:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can't start a secret chat with this user")
    chat = Chat(type=ChatType.SECRET.value, created_by_id=user.id, secret_state="pending", secret_initiator_key_id=key.id)
    chat.members = [
        ChatMember(user_id=user.id, role=MemberRole.MEMBER.value),
        ChatMember(user_id=peer.id, role=MemberRole.MEMBER.value),
    ]
    db.add(chat)
    await db.commit()
    await chat_service.broadcast_chat(db, chat.id, "chat_created", [peer.id])
    return await chat_service.build_chat_out(db, chat.id, user.id)


@router.post("/chats/{chat_id}/accept", response_model=ChatOut)
async def accept_secret_chat(chat_id: int, data: SecretAccept, request: Request, db: DbSession, user: CurrentUser) -> ChatOut:
    chat, _ = await chat_service.require_member(db, chat_id, user.id)
    if chat.type != ChatType.SECRET or chat.created_by_id == user.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Not a secret chat invitation")
    if chat.secret_state != "pending":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This secret chat was already accepted on another device")
    key = await _my_key(db, user.id, data.key_id, current_session_id(request))
    chat.secret_peer_key_id = key.id
    chat.secret_state = "active"
    await db.commit()
    await chat_service.broadcast_chat(db, chat_id, "chat_updated")
    return await chat_service.build_chat_out(db, chat_id, user.id)


@router.delete("/chats/{chat_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_secret_chat(chat_id: int, db: DbSession, user: CurrentUser) -> None:
    """Decline / delete a secret chat: it disappears for both people, with its files."""
    chat, _ = await chat_service.require_member(db, chat_id, user.id)
    if chat.type != ChatType.SECRET:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Not a secret chat")
    members = await chat_service.member_ids(db, chat_id)
    from app.models import Message

    keys = (await db.execute(select(Message.file_key).where(Message.chat_id == chat_id, Message.file_key.is_not(None)))).scalars().all()
    await db.execute(delete(Chat).where(Chat.id == chat_id))
    await db.commit()
    for k in keys:
        await get_storage().delete(k)
    for uid in members:
        await manager.send_to_user(uid, "chat_removed", {"chat_id": chat_id})


async def visible_to_session(db, chats: list[ChatOut], user_id: int, session_id: str) -> list[ChatOut]:
    """A secret chat shows only on the device it belongs to (invitations show on every device)."""
    if not any(c.type == "secret" for c in chats):
        return chats
    my_keys = set((await db.execute(
        select(SecretKey.id).where(SecretKey.user_id == user_id, SecretKey.session_id == session_id)
    )).scalars().all())
    out = []
    for c in chats:
        if c.type != "secret":
            out.append(c)
            continue
        s = c.secret or {}
        if s.get("state") == "pending" and not s.get("is_initiator"):
            out.append(c)  # any device may accept
        elif s.get("my_key_id") in my_keys:
            out.append(c)
    return out


async def require_secret_device(db, chat: Chat, user_id: int, session_id: str) -> None:
    """Only the device bound to a secret chat may send to it."""
    if chat.type != ChatType.SECRET:
        return
    mine = chat.secret_initiator_key_id if chat.created_by_id == user_id else chat.secret_peer_key_id
    key = await db.get(SecretKey, mine) if mine else None
    if key is None or key.session_id != session_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This secret chat belongs to another device")
