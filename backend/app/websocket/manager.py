import asyncio
import logging
from collections import defaultdict
from collections.abc import Iterable
from typing import Any

from fastapi import WebSocket
from fastapi.encoders import jsonable_encoder

logger = logging.getLogger("chatgram.ws")
SEND_TIMEOUT = 5.0  # seconds


class ConnectionManager:
    """Keeps track of open WebSocket connections: user_id -> set of sockets.

    A user may have several tabs/devices open; each gets every event.
    This is an in-process registry, so run the backend with a single worker
    (or put a pub/sub such as Redis in front of it when scaling out).
    """

    def __init__(self) -> None:
        self._connections: dict[int, set[WebSocket]] = defaultdict(set)
        self._lock = asyncio.Lock()

    async def connect(self, user_id: int, websocket: WebSocket) -> bool:
        """Register a socket. Returns True if this is the user's first connection."""
        async with self._lock:
            first = len(self._connections[user_id]) == 0
            self._connections[user_id].add(websocket)
            return first

    async def disconnect(self, user_id: int, websocket: WebSocket) -> bool:
        """Unregister a socket. Returns True if the user has no connections left."""
        async with self._lock:
            sockets = self._connections.get(user_id)
            if not sockets:
                return False
            sockets.discard(websocket)
            if not sockets:
                del self._connections[user_id]
                return True
            return False

    def reset(self) -> None:
        self._connections.clear()

    def is_online(self, user_id: int) -> bool:
        return bool(self._connections.get(user_id))

    def online_user_ids(self) -> set[int]:
        return {uid for uid, s in self._connections.items() if s}

    async def send_to_user(self, user_id: int, event_type: str, data: Any) -> None:
        sockets = list(self._connections.get(user_id, ()))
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
