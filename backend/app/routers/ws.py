import json
import logging
import time

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect, status

try:  # newer Starlette raises this when using a socket the client already closed
    from starlette.websockets import WebSocketDisconnected as _Disconnected
except ImportError:  # pragma: no cover - older Starlette
    _Disconnected = WebSocketDisconnect

from app.core.deps import session_is_active
from app.core.security import TokenError, decode_access_token
from app.database import SessionLocal, utcnow
from app.models import User
from app.services import chat_service
from app.services.calls import calls
from app.services.group_calls import group_calls
from app.websocket.manager import manager

logger = logging.getLogger("chatgram.ws")
router = APIRouter(tags=["websocket"])

# Close code used when the token is missing/expired; the client refreshes and reconnects
WS_UNAUTHORIZED = 4401
TYPING_MIN_INTERVAL = 1.5  # seconds between typing broadcasts per chat


async def _broadcast_presence(user_id: int, online: bool) -> None:
    async with SessionLocal() as db:
        user = await db.get(User, user_id)
        if user is None:
            return
        if not online:
            user.last_seen_at = utcnow()
            await db.commit()
        # Hidden "last seen & online": only your own devices get the event
        hidden = user.last_seen_privacy == "nobody"
        contacts = set() if hidden else await chat_service.contact_ids(db, user_id)
        data = {
            "user_id": user_id,
            "is_online": online,
            "last_seen_at": user.last_seen_at,
        }
    await manager.send_to_users(contacts | {user_id}, "user_online" if online else "user_offline", data)


async def _handle_typing(user_id: int, data: dict, last_typing: dict[int, float]) -> None:
    try:
        chat_id = int(data.get("chat_id"))
    except (TypeError, ValueError):
        return
    now = time.monotonic()
    if now - last_typing.get(chat_id, 0) < TYPING_MIN_INTERVAL:
        return
    last_typing[chat_id] = now
    async with SessionLocal() as db:
        membership = await chat_service.get_membership(db, chat_id, user_id)
        if membership is None:
            return
        user = await db.get(User, user_id)
        members = await chat_service.member_ids(db, chat_id)
    await manager.send_to_users(
        members,
        "typing",
        {"chat_id": chat_id, "user_id": user_id, "display_name": user.display_name if user else ""},
        exclude=user_id,
    )


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: str = Query(default="")) -> None:
    try:
        user_id, session_id = decode_access_token(token)
    except TokenError:
        await websocket.close(code=WS_UNAUTHORIZED, reason="Unauthorized")
        return
    async with SessionLocal() as db:
        if await db.get(User, user_id) is None or not await session_is_active(db, session_id):
            await websocket.close(code=WS_UNAUTHORIZED, reason="Unauthorized")
            return

    await websocket.accept()
    try:
        await websocket.send_json({"type": "connected", "data": {"user_id": user_id}})
    except (WebSocketDisconnect, _Disconnected, RuntimeError):
        return
    first = await manager.connect(user_id, websocket, session_id)
    if first:
        await _broadcast_presence(user_id, True)

    last_typing: dict[int, float] = {}
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                event = json.loads(raw)
                etype = event.get("type")
                data = event.get("data") or {}
                if not isinstance(data, dict):
                    data = {}
            except (json.JSONDecodeError, AttributeError):
                await websocket.send_json({"type": "error", "data": {"detail": "Invalid JSON"}})
                continue

            if etype == "ping":
                await websocket.send_json({"type": "pong", "data": {}})
            elif etype == "typing":
                await _handle_typing(user_id, data, last_typing)
            elif etype == "call_start":
                await calls.start(user_id, websocket, data.get("chat_id"), bool(data.get("video")))
            elif etype == "call_accept":
                await calls.accept(user_id, websocket, data.get("call_id"))
            elif etype == "call_decline":
                await calls.decline(user_id, data.get("call_id"))
            elif etype == "call_hangup":
                await calls.hangup(user_id, data.get("call_id"))
            elif etype == "call_signal":
                await calls.signal(user_id, websocket, data.get("call_id"), data.get("signal"))
            elif etype == "gc_join":
                await group_calls.join(user_id, websocket, data.get("chat_id"), bool(data.get("video")))
            elif etype == "gc_leave":
                await group_calls.leave(user_id, data.get("chat_id"), websocket)
            elif etype == "gc_signal":
                await group_calls.signal(user_id, websocket, data.get("chat_id"), data.get("to_user_id"), data.get("signal"))
            elif etype == "gc_update":
                await group_calls.update(user_id, websocket, data.get("chat_id"), data.get("muted"), data.get("video"))
            else:
                await websocket.send_json(
                    {"type": "error", "data": {"detail": f"Unknown event type: {etype}"}}
                )
    except (WebSocketDisconnect, _Disconnected):
        pass
    except Exception:  # pragma: no cover - unexpected errors shouldn't leak sockets
        logger.exception("WebSocket error for user %s", user_id)
        try:
            await websocket.close(code=status.WS_1011_INTERNAL_ERROR)
        except Exception:
            pass
    finally:
        try:
            await group_calls.socket_closed(user_id, websocket)
            await calls.socket_closed(user_id, websocket)
        except Exception:  # pragma: no cover
            logger.exception("Failed to end calls of closed socket")
        last = await manager.disconnect(user_id, websocket)
        if last:
            await _broadcast_presence(user_id, False)
