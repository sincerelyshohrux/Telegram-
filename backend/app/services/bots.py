"""Bot accounts: tokens, Telegram-style update objects, update queue, webhooks and inline keyboards."""

import asyncio
import hashlib
import hmac
import json
import logging
import re
import secrets
import time
from datetime import timedelta
from typing import Any

import httpx
from fastapi import HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import SessionLocal, utcnow
from app.models import Bot, BotUpdate, Chat, ChatMember, ChatType, User
from app.schemas import MessageOut
from app.websocket.manager import manager

log = logging.getLogger(__name__)

BOTFATHER_USERNAME = "botfather"
COMMAND_RE = re.compile(r"^[a-z0-9_]{1,32}$")
UPDATE_TTL = timedelta(hours=24)
MAX_PENDING_UPDATES = 1000
CALLBACK_TTL_SECONDS = 60


class BotApiError(Exception):
    def __init__(self, code: int, description: str) -> None:
        super().__init__(description)
        self.code = code
        self.description = description


# --- tokens ---------------------------------------------------------------

def hash_secret(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


def new_token(bot_user_id: int) -> tuple[str, str]:
    """Return (token, hash). Only the hash is stored; the token is shown once by BotFather."""
    secret = secrets.token_urlsafe(27)
    return f"{bot_user_id}:{secret}", hash_secret(secret)


async def bot_from_token(db: AsyncSession, token: str) -> Bot | None:
    bot_id, _, secret = token.partition(":")
    if not bot_id.isdigit() or not secret:
        return None
    bot = await db.get(Bot, int(bot_id))
    if bot is None or not hmac.compare_digest(bot.token_hash, hash_secret(secret)):
        return None
    return bot


# --- Telegram-shaped objects -------------------------------------------------

def tg_user(user: Any) -> dict:
    out = {
        "id": user.id,
        "is_bot": bool(getattr(user, "is_bot", False)),
        "first_name": getattr(user, "first_name", None) or user.display_name,
    }
    if getattr(user, "last_name", None):
        out["last_name"] = user.last_name
    if user.username:
        out["username"] = user.username
    return out


def tg_chat(chat: Chat, peer: User | None = None) -> dict:
    if chat.type == ChatType.PRIVATE and peer is not None:
        out = {"id": chat.id, "type": "private", "first_name": peer.first_name}
        if peer.last_name:
            out["last_name"] = peer.last_name
        if peer.username:
            out["username"] = peer.username
        return out
    out = {"id": chat.id, "type": "channel" if chat.type == ChatType.CHANNEL else ("supergroup" if chat.forum else "group"),
           "title": chat.title or ""}
    if chat.username:
        out["username"] = chat.username
    if chat.forum:
        out["is_forum"] = True
    return out


def _entities(text: str) -> list[dict]:
    """bot_command entities, like Telegram sends them (offsets in UTF-16 code units)."""
    ents = []
    for m in re.finditer(r"(?<![\w/])/[a-zA-Z0-9_]{1,32}(?:@[a-zA-Z0-9_]{3,32})?", text):
        offset = len(text[: m.start()].encode("utf-16-le")) // 2
        ents.append({"type": "bot_command", "offset": offset, "length": len(m.group(0).encode("utf-16-le")) // 2})
    return ents


def tg_message(out: MessageOut, chat_obj: dict) -> dict:
    msg: dict[str, Any] = {
        "message_id": out.id,
        "date": int(out.created_at.timestamp()),
        "chat": chat_obj,
    }
    if out.sender is not None:
        msg["from"] = tg_user(out.sender)
    if out.edited_at is not None:
        msg["edit_date"] = int(out.edited_at.timestamp())
    if out.topic_id is not None:
        msg["message_thread_id"] = out.topic_id
    text_key = "caption" if out.file_type else "text"
    if out.text:
        msg[text_key] = out.text
        ents = _entities(out.text)
        if ents:
            msg["caption_entities" if out.file_type else "entities"] = ents
    if out.file_type:
        f = {"file_id": str(out.id), "file_name": out.file_name, "file_size": out.file_size, "url": out.file_url}
        kind = {"image": "photo", "video": "video", "audio": "audio", "voice": "voice",
                "video_note": "video_note", "sticker": "sticker"}.get(out.file_type, "document")
        if kind == "photo":
            msg["photo"] = [f]
        elif kind == "sticker":
            msg["sticker"] = {"file_id": str(out.id), "emoji": out.file_name, "url": out.file_url}
        else:
            if out.duration is not None:
                f["duration"] = out.duration
            msg[kind] = f
    if out.poll is not None:
        msg["poll"] = {"id": str(out.poll.id), "question": out.poll.question,
                       "options": [{"text": o.text, "voter_count": o.votes} for o in out.poll.options]}
    if out.reply_to is not None and not out.reply_to.deleted:
        msg["reply_to_message"] = {
            "message_id": out.reply_to.id,
            "chat": chat_obj,
            "date": msg["date"],
            **({"from": {"id": out.reply_to.sender_id}} if out.reply_to.sender_id else {}),
            **({"text": out.reply_to.text} if out.reply_to.text else {}),
        }
    if out.forward_from_name:
        msg["forward_sender_name"] = out.forward_from_name
    if out.album_id:
        msg["media_group_id"] = out.album_id
    if out.reply_markup:
        msg["reply_markup"] = out.reply_markup
    return msg


async def private_peer(db: AsyncSession, chat_id: int, me_id: int) -> User | None:
    res = await db.execute(
        select(User).join(ChatMember, ChatMember.user_id == User.id)
        .where(ChatMember.chat_id == chat_id, User.id != me_id)
    )
    return res.scalars().first()


async def chat_object(db: AsyncSession, chat: Chat, bot_id: int) -> dict:
    peer = await private_peer(db, chat.id, bot_id) if chat.type == ChatType.PRIVATE else None
    return tg_chat(chat, peer)


# --- inline keyboards ----------------------------------------------------------

def parse_reply_markup(value: Any) -> str | None:
    """Validate an InlineKeyboardMarkup and return it as JSON (None = no keyboard)."""
    if value is None or value == "":
        return None
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError as e:
            raise BotApiError(400, "Bad Request: can't parse reply keyboard markup JSON object") from e
    if not isinstance(value, dict):
        raise BotApiError(400, "Bad Request: reply_markup must be an object")
    rows = value.get("inline_keyboard")
    if rows is None:
        # Reply keyboards / force_reply aren't supported: ignore them like an old client would
        return None
    if not isinstance(rows, list) or len(rows) > 20:
        raise BotApiError(400, "Bad Request: inline_keyboard must be an array of up to 20 rows")
    clean = []
    total = 0
    for row in rows:
        if not isinstance(row, list) or not row or len(row) > 8:
            raise BotApiError(400, "Bad Request: each keyboard row must have 1-8 buttons")
        out_row = []
        for btn in row:
            total += 1
            if not isinstance(btn, dict) or not isinstance(btn.get("text"), str) or not btn["text"].strip():
                raise BotApiError(400, "Bad Request: button text is required")
            b = {"text": btn["text"][:64]}
            if isinstance(btn.get("url"), str):
                if not re.match(r"^https?://", btn["url"], re.IGNORECASE):
                    raise BotApiError(400, "Bad Request: button url must be http(s)")
                b["url"] = btn["url"][:512]
            elif isinstance(btn.get("callback_data"), str):
                data = btn["callback_data"]
                if not 1 <= len(data.encode()) <= 64:
                    raise BotApiError(400, "Bad Request: BUTTON_DATA_INVALID")
                b["callback_data"] = data
            else:
                raise BotApiError(400, "Bad Request: a button needs url or callback_data")
            out_row.append(b)
        clean.append(out_row)
    if total > 100:
        raise BotApiError(400, "Bad Request: too many buttons")
    return json.dumps({"inline_keyboard": clean}) if clean else None


# --- update queue -------------------------------------------------------------

_events: dict[int, asyncio.Event] = {}
_webhook_locks: dict[int, asyncio.Lock] = {}
# query id -> (user_id, bot_id, expires_at)
_callbacks: dict[str, tuple[int, int, float]] = {}


def reset() -> None:
    _events.clear()
    _webhook_locks.clear()
    _callbacks.clear()


def _event(bot_id: int) -> asyncio.Event:
    ev = _events.get(bot_id)
    if ev is None:
        ev = _events[bot_id] = asyncio.Event()
    return ev


async def wait_for_updates(bot_id: int, timeout: float) -> None:
    ev = _event(bot_id)
    ev.clear()
    try:
        await asyncio.wait_for(ev.wait(), timeout)
    except TimeoutError:
        pass


async def enqueue(db: AsyncSession, bot: Bot, payload: dict) -> None:
    db.add(BotUpdate(bot_id=bot.user_id, payload=json.dumps(payload, default=str)))
    await db.commit()
    # Keep the queue bounded: drop the oldest/expired updates of bots that never poll
    count = (await db.execute(select(func.count(BotUpdate.id)).where(BotUpdate.bot_id == bot.user_id))).scalar_one()
    if count > MAX_PENDING_UPDATES:
        cutoff = (await db.execute(
            select(BotUpdate.id).where(BotUpdate.bot_id == bot.user_id)
            .order_by(BotUpdate.id.desc()).offset(MAX_PENDING_UPDATES).limit(1)
        )).scalar_one()
        await db.execute(delete(BotUpdate).where(BotUpdate.bot_id == bot.user_id, BotUpdate.id <= cutoff))
        await db.commit()
    _event(bot.user_id).set()
    if bot.webhook_url:
        asyncio.get_running_loop().create_task(flush_webhook(bot.user_id))


async def get_updates(db: AsyncSession, bot: Bot, offset: int | None, limit: int, timeout: int) -> list[dict]:
    if bot.webhook_url:
        raise BotApiError(409, "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first")
    if offset:
        # Like Telegram: an offset confirms every update before it
        await db.execute(delete(BotUpdate).where(BotUpdate.bot_id == bot.user_id, BotUpdate.id < offset))
    await db.execute(delete(BotUpdate).where(BotUpdate.bot_id == bot.user_id, BotUpdate.created_at < utcnow() - UPDATE_TTL))
    await db.commit()
    deadline = time.monotonic() + timeout
    while True:
        q = select(BotUpdate).where(BotUpdate.bot_id == bot.user_id).order_by(BotUpdate.id).limit(limit)
        if offset:
            q = q.where(BotUpdate.id >= offset)
        rows = (await db.execute(q)).scalars().all()
        if rows:
            return [{"update_id": r.id, **json.loads(r.payload)} for r in rows]
        left = deadline - time.monotonic()
        if left <= 0:
            return []
        await db.commit()  # give the connection back to the pool while waiting
        await wait_for_updates(bot.user_id, left)


async def _post_webhook(url: str, secret: str | None, body: dict) -> int:
    headers = {"X-Telegram-Bot-Api-Secret-Token": secret} if secret else {}
    async with httpx.AsyncClient(timeout=10, follow_redirects=False) as client:
        r = await client.post(url, json=body, headers=headers)
        return r.status_code


async def check_webhook_url(url: str) -> None:
    if not re.match(r"^https?://", url, re.IGNORECASE):
        raise BotApiError(400, "Bad Request: bad webhook: an HTTP(S) URL must be provided for webhook")
    if settings.BOT_WEBHOOK_ALLOW_PRIVATE:
        return
    from app.services.link_preview import UnsafeUrl, _check_host

    try:
        await _check_host(url)
    except UnsafeUrl as e:
        raise BotApiError(400, f"Bad Request: bad webhook: {e}") from e


async def flush_webhook(bot_id: int) -> None:
    """Send pending updates to the bot's webhook in order; stop at the first failure (retried on the next update)."""
    lock = _webhook_locks.setdefault(bot_id, asyncio.Lock())
    if lock.locked():
        return
    async with lock, SessionLocal() as db:
        while True:
            bot = await db.get(Bot, bot_id)
            if bot is None or not bot.webhook_url:
                return
            row = (await db.execute(
                select(BotUpdate).where(BotUpdate.bot_id == bot_id).order_by(BotUpdate.id).limit(1)
            )).scalar_one_or_none()
            if row is None:
                return
            error = None
            try:
                await check_webhook_url(bot.webhook_url)
                code = await _post_webhook(bot.webhook_url, bot.webhook_secret, {"update_id": row.id, **json.loads(row.payload)})
                if not 200 <= code < 300:
                    error = f"Wrong response from the webhook: {code}"
            except BotApiError as e:
                error = e.description
            except httpx.HTTPError as e:
                error = f"Connection failed: {type(e).__name__}"
            if error:
                bot.webhook_error = error[:255]
                await db.commit()
                return
            bot.webhook_error = None
            await db.delete(row)
            await db.commit()


# --- dispatch -------------------------------------------------------------------

def _addressed(out: MessageOut, bot_user: User) -> bool:
    """Privacy mode in groups: bots only see commands, mentions and replies to them."""
    text = (out.text or "").strip()
    name = (bot_user.username or "").lower()
    if text.startswith("/"):
        cmd = text.split()[0]
        return "@" not in cmd or cmd.split("@", 1)[1].lower() == name
    if name and f"@{name}" in text.lower():
        return True
    return out.reply_to is not None and out.reply_to.sender_id == bot_user.id


async def dispatch_message(db: AsyncSession, out: MessageOut, sender: User) -> None:
    """Called for every new message: queue an update for each bot in the chat."""
    if sender.is_bot or out.thread_root_id is not None or out.service:
        return  # bots don't see other bots (or channel comment threads)
    try:
        rows = (await db.execute(
            select(User, Bot).join(ChatMember, ChatMember.user_id == User.id).join(Bot, Bot.user_id == User.id)
            .where(ChatMember.chat_id == out.chat_id, User.id != sender.id)
        )).all()
        if not rows:
            return
        chat = await db.get(Chat, out.chat_id)
        if chat is None or chat.type == ChatType.CHANNEL:
            return
        for bot_user, bot in rows:
            if bot_user.username == BOTFATHER_USERNAME:
                from app.services import botfather

                await botfather.handle(db, bot_user, sender, chat, out.text or "", out)
                continue
            if chat.type != ChatType.PRIVATE and not _addressed(out, bot_user):
                continue
            await enqueue(db, bot, {"message": tg_message(out, tg_chat(chat, sender))})
    except Exception:  # a broken bot must never break sending messages
        log.exception("bot dispatch failed for message %s", out.id)


# --- callback queries ---------------------------------------------------------

async def press_button(db: AsyncSession, user: User, message_id: int, data: str) -> str:
    from app.services.chat_service import require_member
    from app.services.message_service import load_message
    from app.services.serializers import message_out

    msg = await load_message(db, message_id)
    if msg is None or msg.deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    chat, _ = await require_member(db, msg.chat_id, user.id)
    markup = json.loads(msg.reply_markup) if msg.reply_markup else {}
    buttons = [b for row in markup.get("inline_keyboard", []) for b in row]
    if not any(b.get("callback_data") == data for b in buttons):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This button is no longer available")
    bot = await db.get(Bot, msg.sender_id) if msg.sender_id else None
    if bot is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Not a bot message")
    now = time.monotonic()
    for k in [k for k, v in _callbacks.items() if v[2] < now]:
        _callbacks.pop(k, None)
    query_id = secrets.token_hex(8)
    _callbacks[query_id] = (user.id, bot.user_id, now + CALLBACK_TTL_SECONDS)
    bot_user = await db.get(User, bot.user_id)
    if bot_user is not None and bot_user.username == BOTFATHER_USERNAME:
        from app.services import botfather

        _callbacks.pop(query_id, None)
        await botfather.handle(db, bot_user, user, chat, data, None)
        return query_id
    out = message_out(msg)
    await enqueue(db, bot, {"callback_query": {
        "id": query_id,
        "from": tg_user(user),
        "message": tg_message(out, await chat_object(db, chat, bot.user_id)),
        "chat_instance": str(chat.id),
        "data": data,
    }})
    return query_id


async def answer_callback(bot: Bot, query_id: str, text: str | None, show_alert: bool, url: str | None) -> None:
    entry = _callbacks.pop(query_id, None)
    if entry is None or entry[1] != bot.user_id or entry[2] < time.monotonic():
        raise BotApiError(400, "Bad Request: query is too old and response timeout expired or query ID is invalid")
    if url and not re.match(r"^https?://", url, re.IGNORECASE):
        url = None
    await manager.send_to_user(entry[0], "callback_answer", {
        "query_id": query_id, "text": (text or "")[:200], "show_alert": bool(show_alert), "url": url,
    })


def load_commands(bot: Bot) -> list[dict]:
    try:
        cmds = json.loads(bot.commands or "[]")
    except ValueError:
        return []
    return [c for c in cmds if isinstance(c, dict) and "command" in c]


def clean_commands(value: Any) -> list[dict]:
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError as e:
            raise BotApiError(400, "Bad Request: can't parse commands JSON") from e
    if not isinstance(value, list) or len(value) > 100:
        raise BotApiError(400, "Bad Request: commands must be an array of up to 100 commands")
    out = []
    for c in value:
        if not isinstance(c, dict):
            raise BotApiError(400, "Bad Request: invalid command")
        cmd = str(c.get("command", "")).lstrip("/").lower()
        desc = str(c.get("description", "")).strip()
        if not COMMAND_RE.match(cmd):
            raise BotApiError(400, "Bad Request: command must be 1-32 characters: a-z, 0-9 and _")
        if not 1 <= len(desc) <= 256:
            raise BotApiError(400, "Bad Request: command description must be 1-256 characters")
        out.append({"command": cmd, "description": desc})
    return out
