import asyncio
import logging
from collections import defaultdict
from collections.abc import Iterable
from typing import Any

from fastapi import WebSocket
from fastapi.encoders import jsonable_encoder

logger = logging.getLogger("chatgram.ws")
SEND_TIMEOUT = 5.0  # seconds

# Close code telling the client its session was terminated (log out, don't retry)
WS_SESSION_TERMINATED = 4403


class ConnectionManager:
    """Keeps track of open WebSocket connections: user_id -> {socket: session_id}.

    A user may have several tabs/devices open; each gets every event.
    This is an in-process registry, so run the backend with a single worker
    (or put a pub/sub such as Redis in front of it when scaling out).
    """

    def __init__(self) -> None:
        self._connections: dict[int, dict[WebSocket, str]] = defaultdict(dict)
        self._lock = asyncio.Lock()

    async def connect(self, user_id: int, websocket: WebSocket, session_id: str = "") -> bool:
        """Register a socket. Returns True if this is the user's first connection."""
        async with self._lock:
            first = len(self._connections[user_id]) == 0
            self._connections[user_id][websocket] = session_id
            return first

    async def disconnect(self, user_id: int, websocket: WebSocket) -> bool:
        """Unregister a socket. Returns True if the user has no connections left."""
        async with self._lock:
            sockets = self._connections.get(user_id)
            if not sockets or websocket not in sockets:
                return False
            del sockets[websocket]
            if not sockets:
                del self._connections[user_id]
                return True
            return False

    def reset(self) -> None:
        self._connections.clear()

    def is_online(self, user_id: int) -> bool:
        return bool(self._connections.get(user_id))

    def session_online(self, user_id: int, session_id: str) -> bool:
        return session_id in self._connections.get(user_id, {}).values()

    def sockets_of(self, user_id: int) -> list[WebSocket]:
        return list(self._connections.get(user_id, {}).keys())

    def online_user_ids(self) -> set[int]:
        return {uid for uid, s in self._connections.items() if s}

    async def close_session(self, user_id: int, session_id: str) -> None:
        """Tell every socket of a terminated session and close it."""
        sockets = [ws for ws, sid in list(self._connections.get(user_id, {}).items()) if sid == session_id]
        for ws in sockets:
            try:
                await asyncio.wait_for(
                    ws.send_json({"type": "session_terminated", "data": {}}), timeout=SEND_TIMEOUT
                )
                await ws.close(code=WS_SESSION_TERMINATED)
            except Exception:
                logger.debug("Failed to close socket of user %s", user_id, exc_info=True)
            await self.disconnect(user_id, ws)

    async def send_to_user(self, user_id: int, event_type: str, data: Any) -> None:
        sockets = list(self._connections.get(user_id, {}).keys())
        if not sockets:
            return
        payload = jsonable_encoder({"type": event_type, "data": data})
        for ws in sockets:
            try:
                await asyncio.wait_for(ws.send_json(payload), timeout=SEND_TIMEOUT)
            except Exception:
                # Dead or stuck socket: forget it so it doesn't slow down future broadcasts
                logger.debug("Dropping socket of user %s", user_id, exc_info=True)
                await self.disconnect(user_id, ws)

    async def send_to_users(
        self, user_ids: Iterable[int], event_type: str, data: Any, exclude: int | None = None
    ) -> None:
        targets = {uid for uid in user_ids if uid != exclude}
        await asyncio.gather(*(self.send_to_user(uid, event_type, data) for uid in targets))


manager = ConnectionManager()
