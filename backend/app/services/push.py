"""Who gets a push notification, and what it says.

A device gets a push only while it has no live WebSocket (the app is closed or asleep);
open apps show their own notifications. Muted chats and silent messages don't push.
"""

import asyncio
import logging
import re
from datetime import datetime, timezone
from urllib.parse import urlsplit

import httpx
from sqlalchemy import delete, select

from app.config import settings
from app.database import SessionLocal
from app.models import Chat, ChatMember, ChatType, PushSubscription, RefreshToken, User
from app.schemas import MessageOut
from app.services import webpush
from app.websocket.manager import manager

log = logging.getLogger(__name__)

FILE_LABELS = {
    "image": "📷 Photo", "video": "📹 Video", "voice": "🎤 Voice message", "video_note": "📹 Video message",
    "audio": "🎵 Audio", "file": "📎 File", "sticker": "Sticker", "poll": "📊 Poll",
}

_tasks: set[asyncio.Task] = set()


def endpoint_allowed(endpoint: str) -> bool:
    parts = urlsplit(endpoint)
    if parts.scheme != "https" or not parts.hostname:
        return False
    host = parts.hostname.lower()
    allowed = [h.strip().lower() for h in settings.PUSH_SERVICE_HOSTS.split(",") if h.strip()]
    return any(host == h or host.endswith("." + h) for h in allowed)


def _plain(text: str) -> str:
    text = re.sub(r"```(?:\w*\n)?([\s\S]+?)```", r"\1", text)
    text = re.sub(r"\[([^\]\n]+)\]\((https?://[^\s)]+)\)", r"\1", text)
    text = re.sub(r"(\*\*|__|~~|`)", "", text)
    text = re.sub(r"\|\|([\s\S]+?)\|\|", "░░░░", text)
    return " ".join(text.split())


def preview(out: MessageOut) -> str:
    label = FILE_LABELS.get(out.file_type or "", "")
    if out.file_type == "sticker":
        label = f"{out.file_name or ''} Sticker".strip()
    if out.file_type == "poll" and out.poll:
        label = f"📊 {out.poll.question}"
        return label[:160]
    text = _plain(out.text or "")
    body = f"{label}, {text}" if label and text else (label or text)
    return body[:160] or "New message"


def _spawn(coro) -> None:
    if not settings.PUSH_ENABLED:
        coro.close()
        return
    task = asyncio.get_running_loop().create_task(coro)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


def notify_message(out: MessageOut, sender: User, recipient_ids: list[int]) -> None:
    """Queue pushes for a new message (doesn't wait for the push services)."""
    if out.silent or out.thread_root_id is not None:
        return
    targets = [uid for uid in recipient_ids if uid != sender.id]
    if targets:
        _spawn(_push_message(out, sender.display_name, targets))


def notify_call(callee_id: int, caller_name: str, chat_id: int, video: bool) -> None:
    _spawn(_deliver_to_users([callee_id], {
        "type": "call", "chat_id": chat_id,
        "title": caller_name, "body": f"Incoming {'video' if video else 'voice'} call",
        "tag": f"call-{chat_id}", "url": f"/c/{chat_id}",
    }, urgency="high", ttl=45))


async def _push_message(out: MessageOut, sender_name: str, targets: list[int]) -> None:
    async with SessionLocal() as db:
        chat = await db.get(Chat, out.chat_id)
        if chat is None:
            return
        now = datetime.now(timezone.utc)
        rows = (await db.execute(
            select(ChatMember.user_id, ChatMember.muted_until)
            .where(ChatMember.chat_id == chat.id, ChatMember.user_id.in_(targets))
        )).all()
    users = []
    for uid, muted_until in rows:
        if muted_until is not None:
            mu = muted_until if muted_until.tzinfo else muted_until.replace(tzinfo=timezone.utc)
            if mu > now:
                continue
        users.append(uid)
    if not users:
        return
    if chat.type == ChatType.SECRET:
        title, body = sender_name, "🔒 New secret message"
    elif chat.type == ChatType.PRIVATE:
        title, body = sender_name, preview(out)
    elif chat.type == ChatType.CHANNEL:
        title, body = chat.title or "Channel", preview(out)
    else:
        title, body = chat.title or "Group", f"{sender_name}: {preview(out)}"
    await _deliver_to_users(users, {
        "type": "message", "chat_id": chat.id, "message_id": out.id,
        "title": title, "body": body, "tag": f"chat-{chat.id}", "url": f"/c/{chat.id}",
    })


async def _deliver_to_users(user_ids: list[int], payload: dict, *, urgency: str = "normal", ttl: int = 86400) -> None:
    async with SessionLocal() as db:
        subs = (await db.execute(
            select(PushSubscription)
            .join(RefreshToken, (RefreshToken.session_id == PushSubscription.session_id)
                  & (RefreshToken.user_id == PushSubscription.user_id) & RefreshToken.revoked.is_(False)
                  & (RefreshToken.expires_at > datetime.now(timezone.utc)))
            .where(PushSubscription.user_id.in_(user_ids))
            .distinct()
        )).scalars().all()
        gone: list[int] = []
        for sub in subs:
            if manager.session_online(sub.user_id, sub.session_id) or not endpoint_allowed(sub.endpoint):
                continue
            data = payload if sub.preview or payload["type"] != "message" else {**payload, "body": "New message"}
            try:
                code = await webpush.send(sub.endpoint, sub.p256dh, sub.auth, data, urgency=urgency, ttl=ttl,
                                          topic=data.get("tag"))
            except (httpx.HTTPError, ValueError) as e:
                log.info("push failed: %s", type(e).__name__)
                continue
            if code in (404, 410):
                gone.append(sub.id)
        if gone:
            await db.execute(delete(PushSubscription).where(PushSubscription.id.in_(gone)))
            await db.commit()
