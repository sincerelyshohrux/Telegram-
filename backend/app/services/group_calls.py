"""Group voice/video chats (mesh WebRTC, in memory like 1-to-1 calls).

Every participant connects directly to every other one, so rooms are capped
(GROUP_CALL_MAX). The server keeps the room list and relays signalling.
"""

import asyncio
import logging
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from fastapi import WebSocket
from fastapi.encoders import jsonable_encoder
from sqlalchemy import select

from app.config import settings
from app.database import SessionLocal, utcnow
from app.models import Chat, ChatMember, ChatType, User
from app.services.serializers import user_out
from app.websocket.manager import manager

logger = logging.getLogger("chatgram.group_calls")


@dataclass
class Participant:
    user_id: int
    ws: WebSocket
    user: dict
    muted: bool = False
    video: bool = False
    joined_at: datetime = field(default_factory=utcnow)

    def public(self) -> dict:
        return {"user": self.user, "muted": self.muted, "video": self.video, "joined_at": self.joined_at}


@dataclass
class Room:
    chat_id: int
    started_at: datetime = field(default_factory=utcnow)
    participants: dict[int, Participant] = field(default_factory=dict)


async def _send(ws: WebSocket, event: str, data: Any) -> None:
    try:
        await ws.send_json(jsonable_encoder({"type": event, "data": data}))
    except Exception:
        logger.debug("group call event to closed socket dropped", exc_info=True)


class GroupCallRegistry:
    def __init__(self) -> None:
        self.rooms: dict[int, Room] = {}
        self.user_room: dict[int, int] = {}
        self._lock = asyncio.Lock()

    def reset(self) -> None:
        self.rooms.clear()
        self.user_room.clear()

    def state(self, chat_id: int) -> dict:
        room = self.rooms.get(chat_id)
        if room is None:
            return {"chat_id": chat_id, "active": False, "participants": []}
        return {
            "chat_id": chat_id,
            "active": True,
            "started_at": room.started_at,
            "participants": [p.public() for p in room.participants.values()],
        }

    async def _broadcast_state(self, chat_id: int) -> None:
        async with SessionLocal() as db:
            res = await db.execute(select(ChatMember.user_id).where(ChatMember.chat_id == chat_id))
            members = set(res.scalars().all())
        await manager.send_to_users(members, "gc_state", self.state(chat_id))

    async def join(self, user_id: int, ws: WebSocket, chat_id: Any, video: bool) -> None:
        try:
            chat_id = int(chat_id)
        except (TypeError, ValueError):
            return await _send(ws, "gc_error", {"detail": "Invalid chat"})
        async with SessionLocal() as db:
            chat = await db.get(Chat, chat_id)
            member = (
                await db.execute(select(ChatMember).where(ChatMember.chat_id == chat_id, ChatMember.user_id == user_id))
            ).scalar_one_or_none()
            if chat is None or member is None:
                return await _send(ws, "gc_error", {"detail": "Chat not found"})
            if chat.type == ChatType.PRIVATE:
                return await _send(ws, "gc_error", {"detail": "Group calls are for groups and channels"})
            user = await db.get(User, user_id)
            info = user_out(user).model_dump(mode="json")

        async with self._lock:
            current = self.user_room.get(user_id)
            if current is not None and current != chat_id:
                return await _send(ws, "gc_error", {"detail": "You are already in another group call"})
            room = self.rooms.setdefault(chat_id, Room(chat_id=chat_id))
            if user_id not in room.participants and len(room.participants) >= settings.GROUP_CALL_MAX:
                if not room.participants:
                    self.rooms.pop(chat_id, None)
                return await _send(ws, "gc_error", {"detail": f"This call is full ({settings.GROUP_CALL_MAX} people)"})
            old = room.participants.get(user_id)
            room.participants[user_id] = Participant(user_id=user_id, ws=ws, user=info, video=bool(video))
            self.user_room[user_id] = chat_id
            others = [p for p in room.participants.values() if p.user_id != user_id]

        if old is not None and old.ws is not ws:  # rejoined from another tab
            await _send(old.ws, "gc_ended", {"chat_id": chat_id, "reason": "joined_elsewhere"})
        await _send(ws, "gc_joined", {"chat_id": chat_id, "participants": [p.public() for p in others]})
        for p in others:
            await _send(p.ws, "gc_peer_joined", {"chat_id": chat_id, **room.participants[user_id].public()})
        await self._broadcast_state(chat_id)

    async def leave(self, user_id: int, chat_id: Any, ws: WebSocket | None = None) -> None:
        try:
            chat_id = int(chat_id)
        except (TypeError, ValueError):
            return
        async with self._lock:
            room = self.rooms.get(chat_id)
            p = room.participants.get(user_id) if room else None
            if room is None or p is None or (ws is not None and p.ws is not ws):
                return
            del room.participants[user_id]
            self.user_room.pop(user_id, None)
            others = list(room.participants.values())
            if not others:
                self.rooms.pop(chat_id, None)
        for o in others:
            await _send(o.ws, "gc_peer_left", {"chat_id": chat_id, "user_id": user_id})
        await self._broadcast_state(chat_id)

    async def signal(self, user_id: int, ws: WebSocket, chat_id: Any, to_user_id: Any, data: Any) -> None:
        try:
            room = self.rooms.get(int(chat_id))
            target_id = int(to_user_id)
        except (TypeError, ValueError):
            return
        if room is None:
            return
        me, target = room.participants.get(user_id), room.participants.get(target_id)
        if me is None or me.ws is not ws or target is None:
            return
        await _send(target.ws, "gc_signal", {"chat_id": room.chat_id, "from_user_id": user_id, "data": data})

    async def update(self, user_id: int, ws: WebSocket, chat_id: Any, muted: Any, video: Any) -> None:
        try:
            room = self.rooms.get(int(chat_id))
        except (TypeError, ValueError):
            return
        p = room.participants.get(user_id) if room else None
        if p is None or p.ws is not ws:
            return
        if muted is not None:
            p.muted = bool(muted)
        if video is not None:
            p.video = bool(video)
        for o in room.participants.values():
            if o.user_id != user_id:
                await _send(o.ws, "gc_peer_updated", {"chat_id": room.chat_id, "user_id": user_id, "muted": p.muted, "video": p.video})

    async def socket_closed(self, user_id: int, ws: WebSocket) -> None:
        chat_id = self.user_room.get(user_id)
        if chat_id is not None:
            await self.leave(user_id, chat_id, ws)


group_calls = GroupCallRegistry()
