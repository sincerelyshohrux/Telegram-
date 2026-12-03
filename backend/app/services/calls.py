"""Live 1-to-1 calls: who is calling whom, and WebRTC signalling relay.

Media flows peer-to-peer (WebRTC); the server only relays the offer/answer/ICE
messages between the two browser tabs that are in the call. Like the rest of the
realtime layer this lives in memory, so run a single backend worker.
"""

import asyncio
import logging
from dataclasses import dataclass, field
from typing import Any

from fastapi import WebSocket
from fastapi.encoders import jsonable_encoder
from sqlalchemy import select

from app.config import settings
from app.database import SessionLocal, utcnow
from app.models import Call, Chat, ChatMember, ChatType, User
from app.services.serializers import user_out
from app.websocket.manager import manager

logger = logging.getLogger("chatgram.calls")


@dataclass
class LiveCall:
    id: int
    caller_id: int
    callee_id: int
    is_video: bool
    caller_ws: WebSocket
    callee_ws: WebSocket | None = None
    timeout: asyncio.Task | None = field(default=None, repr=False)


async def _send(ws: WebSocket | None, event_type: str, data: Any) -> None:
    if ws is None:
        return
    try:
        await ws.send_json(jsonable_encoder({"type": event_type, "data": data}))
    except Exception:
        logger.debug("call event to closed socket dropped", exc_info=True)


def call_payload(call: Call) -> dict:
    duration = None
    if call.answered_at and call.ended_at:
        duration = int((call.ended_at - call.answered_at).total_seconds())
    return {
        "id": call.id,
        "chat_id": call.chat_id,
        "caller_id": call.caller_id,
        "callee_id": call.callee_id,
        "is_video": call.is_video,
        "status": call.status,
        "started_at": call.started_at,
        "answered_at": call.answered_at,
        "ended_at": call.ended_at,
        "duration": duration,
    }


class CallRegistry:
    def __init__(self) -> None:
        self.calls: dict[int, LiveCall] = {}
        self.busy: dict[int, int] = {}  # user_id -> call_id
        self._lock = asyncio.Lock()

    def reset(self) -> None:
        for c in self.calls.values():
            if c.timeout:
                c.timeout.cancel()
        self.calls.clear()
        self.busy.clear()

    async def _finish(self, live: LiveCall, status: str) -> dict | None:
        """Persist the final state and forget the live call."""
        async with self._lock:
            if self.calls.pop(live.id, None) is None:
                return None
            for uid in (live.caller_id, live.callee_id):
                if self.busy.get(uid) == live.id:
                    del self.busy[uid]
        if live.timeout and live.timeout is not asyncio.current_task():
            live.timeout.cancel()
        async with SessionLocal() as db:
            call = await db.get(Call, live.id)
            if call is None:
                return None
            call.status = status
            call.ended_at = utcnow()
            await db.commit()
            return call_payload(call)

    async def start(self, user_id: int, ws: WebSocket, chat_id: Any, video: bool) -> None:
        try:
            chat_id = int(chat_id)
        except (TypeError, ValueError):
            await _send(ws, "call_error", {"detail": "Invalid chat"})
            return
        async with SessionLocal() as db:
            chat = await db.get(Chat, chat_id)
            res = await db.execute(select(ChatMember.user_id).where(ChatMember.chat_id == chat_id))
            members = set(res.scalars().all())
            if chat is None or user_id not in members:
                await _send(ws, "call_error", {"detail": "Chat not found"})
                return
            others = members - {user_id}
            if chat.type != ChatType.PRIVATE or len(others) != 1:
                await _send(ws, "call_error", {"detail": "Calls are available in private chats"})
                return
            callee_id = others.pop()
            callee_user = await db.get(User, callee_id)
            if callee_user is not None and callee_user.is_bot:
                await _send(ws, "call_error", {"detail": "Bots can't be called"})
                return
            from app.services.blocks import block_state

            i_blocked, they_blocked = await block_state(db, user_id, callee_id)
            if i_blocked or they_blocked:
                await _send(ws, "call_error", {"detail": "Unblock this user to call" if i_blocked else "You can't call this user"})
                return
            if user_id in self.busy:
                await _send(ws, "call_error", {"detail": "You are already in a call"})
                return
            caller = await db.get(User, user_id)
            callee = await db.get(User, callee_id)
            call = Call(chat_id=chat_id, caller_id=user_id, callee_id=callee_id, is_video=bool(video))
            db.add(call)
            if callee_id in self.busy:
                call.status = "busy"
                call.ended_at = utcnow()
            await db.commit()
            await db.refresh(call)
            payload = call_payload(call)
            caller_info, callee_info = user_out(caller), user_out(callee)

        if payload["status"] == "busy":
            await _send(ws, "call_ended", {"call": payload, "reason": "busy", "peer": callee_info})
            return

        live = LiveCall(id=payload["id"], caller_id=user_id, callee_id=callee_id, is_video=bool(video), caller_ws=ws)
        async with self._lock:
            self.calls[live.id] = live
            self.busy[user_id] = live.id
            self.busy[callee_id] = live.id
        live.timeout = asyncio.create_task(self._ring_timeout(live))
        await _send(ws, "call_ringing", {"call": payload, "peer": callee_info})
        await manager.send_to_user(callee_id, "call_incoming", {"call": payload, "peer": caller_info})
        from app.services import push

        push.notify_call(callee_id, caller_info.display_name, chat_id, bool(video))

    async def _ring_timeout(self, live: LiveCall) -> None:
        try:
            await asyncio.sleep(settings.CALL_RING_TIMEOUT_SECONDS)
        except asyncio.CancelledError:
            return
        if live.callee_ws is None:
            payload = await self._finish(live, "missed")
            if payload:
                await _send(live.caller_ws, "call_ended", {"call": payload, "reason": "no_answer"})
                await manager.send_to_user(live.callee_id, "call_ended", {"call": payload, "reason": "missed"})

    def _get(self, call_id: Any) -> LiveCall | None:
        try:
            return self.calls.get(int(call_id))
        except (TypeError, ValueError):
            return None

    async def accept(self, user_id: int, ws: WebSocket, call_id: Any) -> None:
        live = self._get(call_id)
        if live is None or live.callee_id != user_id or live.callee_ws is not None:
            await _send(ws, "call_ended", {"call": {"id": call_id}, "reason": "unavailable"})
            return
        live.callee_ws = ws
        if live.timeout:
            live.timeout.cancel()
        async with SessionLocal() as db:
            call = await db.get(Call, live.id)
            if call is not None:
                call.status = "active"
                call.answered_at = utcnow()
                await db.commit()
                payload = call_payload(call)
            else:
                payload = {"id": live.id}
        await _send(live.caller_ws, "call_accepted", {"call": payload})
        # Other tabs/devices of the callee stop ringing
        for other in [w for w in manager.sockets_of(user_id) if w is not ws]:
            await _send(other, "call_ended", {"call": payload, "reason": "answered_elsewhere"})

    async def decline(self, user_id: int, call_id: Any) -> None:
        live = self._get(call_id)
        if live is None or live.callee_id != user_id or live.callee_ws is not None:
            return
        payload = await self._finish(live, "declined")
        if payload:
            await _send(live.caller_ws, "call_ended", {"call": payload, "reason": "declined"})
            await manager.send_to_user(user_id, "call_ended", {"call": payload, "reason": "declined"})

    async def hangup(self, user_id: int, call_id: Any, reason: str = "hangup") -> None:
        live = self._get(call_id)
        if live is None or user_id not in (live.caller_id, live.callee_id):
            return
        answered = live.callee_ws is not None
        payload = await self._finish(live, "ended" if answered else "missed")
        if not payload:
            return
        data = {"call": payload, "reason": reason}
        await _send(live.caller_ws, "call_ended", data)
        if answered:
            await _send(live.callee_ws, "call_ended", data)
        else:
            await manager.send_to_user(live.callee_id, "call_ended", data)

    async def signal(self, user_id: int, ws: WebSocket, call_id: Any, data: Any) -> None:
        """Relay an offer/answer/ICE candidate to the other side of the call."""
        live = self._get(call_id)
        if live is None or live.callee_ws is None:
            return
        if user_id == live.caller_id and ws is live.caller_ws:
            target = live.callee_ws
        elif user_id == live.callee_id and ws is live.callee_ws:
            target = live.caller_ws
        else:
            return
        await _send(target, "call_signal", {"call_id": live.id, "data": data})

    async def socket_closed(self, user_id: int, ws: WebSocket) -> None:
        for live in list(self.calls.values()):
            if live.caller_ws is ws or live.callee_ws is ws:
                await self.hangup(user_id, live.id, reason="disconnected")


calls = CallRegistry()
