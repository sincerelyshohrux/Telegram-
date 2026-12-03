"""Telegram-compatible HTTP Bot API: /api/bot<token>/<method>.

Libraries that let you change the API address work against it, e.g.
python-telegram-bot: Application.builder().token(TOKEN).base_url("https://host/api/bot")
aiogram:            TelegramAPIServer.from_base("https://host/api")
"""

import json
import re
from typing import Any

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from starlette.convertors import Convertor, register_url_convertor
from starlette.datastructures import UploadFile

from app.config import settings
from app.core.deps import CurrentUser, DbSession
from app.database import utcnow
from app.models import Bot, BotUpdate, Chat, ChatMember, ChatType, User
from app.schemas import UserOut
from app.schemas.message import MAX_TEXT_LENGTH
from app.services import bots, chat_service, message_service
from app.services.botfather import ensure_botfather
from app.services.bots import BotApiError
from app.services.serializers import message_out, user_out
from app.services.storage import get_storage
from app.websocket.manager import manager


class BotTokenConvertor(Convertor):
    regex = r"[0-9]+:[A-Za-z0-9_-]+"

    def convert(self, value: str) -> str:
        return value

    def to_string(self, value: str) -> str:
        return value


register_url_convertor("bottoken", BotTokenConvertor())

router = APIRouter(prefix="/api", tags=["bot api"])
user_router = APIRouter(prefix="/api", tags=["bots"])


def _fail(code: int, description: str) -> JSONResponse:
    return JSONResponse(status_code=code, content={"ok": False, "error_code": code, "description": description})


def _int(params: dict, name: str, required: bool = True) -> int | None:
    v = params.get(name)
    if v is None or v == "":
        if required:
            raise BotApiError(400, f"Bad Request: {name} is required")
        return None
    try:
        return int(v)
    except (TypeError, ValueError) as e:
        raise BotApiError(400, f"Bad Request: {name} must be an integer") from e


def _bool(params: dict, name: str) -> bool:
    v = params.get(name)
    return v is True or (isinstance(v, str) and v.lower() in ("1", "true", "yes"))


def _json(params: dict, name: str) -> Any:
    v = params.get(name)
    if isinstance(v, str):
        try:
            return json.loads(v)
        except ValueError:
            return None
    return v


async def _chat_for(db, bot: Bot, params: dict) -> tuple[Chat, ChatMember]:
    raw = params.get("chat_id")
    if raw is None or raw == "":
        raise BotApiError(400, "Bad Request: chat_id is required")
    chat = None
    if isinstance(raw, str) and raw.startswith("@"):
        chat = (await db.execute(select(Chat).where(Chat.username == raw[1:].lower()))).scalar_one_or_none()
    else:
        chat = await db.get(Chat, _int(params, "chat_id"))
    membership = await chat_service.get_membership(db, chat.id, bot.user_id) if chat else None
    if chat is None or membership is None:
        raise BotApiError(400, "Bad Request: chat not found")
    return chat, membership


async def _bot_user(db, bot: Bot) -> User:
    user = await db.get(User, bot.user_id)
    assert user is not None
    return user


def _reply_to(params: dict) -> int | None:
    rp = _json(params, "reply_parameters")
    if isinstance(rp, dict) and rp.get("message_id"):
        return int(rp["message_id"])
    return _int(params, "reply_to_message_id", required=False)


async def _send(db, bot: Bot, params: dict, files: dict, *, kind: str | None = None) -> dict:
    chat, membership = await _chat_for(db, bot, params)
    me = await _bot_user(db, bot)
    text = str(params.get("caption" if kind else "text") or "")
    if len(text) > MAX_TEXT_LENGTH:
        raise BotApiError(400, "Bad Request: message is too long")
    stored = None
    if kind:
        upload = files.get(kind)
        if upload is None:
            raise BotApiError(400, f"Bad Request: upload the {kind} as multipart/form-data (file ids and URLs aren't supported)")
        stored = await get_storage().save(upload, "files", settings.max_upload_bytes)
    elif not text.strip():
        raise BotApiError(400, "Bad Request: message text is empty")
    try:
        out = await message_service.create_message(
            db, chat_id=chat.id, sender=me, membership=membership, text=text,
            reply_to_id=_reply_to(params), stored=stored,
            voice_duration=(_int(params, "duration", required=False) or 0) if kind in ("voice", "video_note") else None,
            video_note=kind == "video_note",
            silent=_bool(params, "disable_notification"),
            topic_id=_int(params, "message_thread_id", required=False),
            reply_markup=bots.parse_reply_markup(params.get("reply_markup")),
        )
    except BaseException:
        if stored is not None:
            await get_storage().delete(stored.key)
        raise
    return bots.tg_message(out, await bots.chat_object(db, chat, bot.user_id))


async def m_get_me(db, bot, params, files):
    me = await _bot_user(db, bot)
    return {**bots.tg_user(me), "can_join_groups": True, "can_read_all_group_messages": False,
            "supports_inline_queries": False}


async def m_get_updates(db, bot, params, files):
    limit = max(1, min(_int(params, "limit", required=False) or 100, 100))
    timeout = max(0, min(_int(params, "timeout", required=False) or 0, 50))
    return await bots.get_updates(db, bot, _int(params, "offset", required=False), limit, timeout)


async def m_send_message(db, bot, params, files):
    return await _send(db, bot, params, files)


def _file_method(kind: str):
    async def method(db, bot, params, files):
        return await _send(db, bot, params, files, kind=kind)
    return method


async def _own_message(db, bot: Bot, params: dict):
    chat, _ = await _chat_for(db, bot, params)
    msg = await message_service.load_message(db, _int(params, "message_id"))
    if msg is None or msg.chat_id != chat.id or msg.deleted:
        raise BotApiError(400, "Bad Request: message to edit not found")
    if msg.sender_id != bot.user_id:
        raise BotApiError(400, "Bad Request: message can't be edited")
    return chat, msg


async def _edit(db, bot, params, *, text: bool, markup: bool):
    chat, msg = await _own_message(db, bot, params)
    changed = False
    if text:
        new = str(params.get("text") if "text" in params else params.get("caption") or "")
        if not new.strip() and not msg.file_url:
            raise BotApiError(400, "Bad Request: message text is empty")
        if len(new) > MAX_TEXT_LENGTH:
            raise BotApiError(400, "Bad Request: message is too long")
        if new != msg.text:
            msg.text = new
            msg.edited_at = utcnow()
            changed = True
    if markup or "reply_markup" in params:
        new_markup = bots.parse_reply_markup(params.get("reply_markup"))
        if new_markup != msg.reply_markup:
            msg.reply_markup = new_markup
            changed = True
    if not changed:
        raise BotApiError(400, "Bad Request: message is not modified")
    await db.commit()
    loaded = await message_service.load_message(db, msg.id)
    out = message_out(loaded)
    await manager.send_to_users(await chat_service.member_ids(db, chat.id), "message_edited", {"message": out})
    return bots.tg_message(out, await bots.chat_object(db, chat, bot.user_id))


async def m_edit_text(db, bot, params, files):
    return await _edit(db, bot, params, text=True, markup=False)


async def m_edit_markup(db, bot, params, files):
    return await _edit(db, bot, params, text=False, markup=True)


async def m_delete_message(db, bot, params, files):
    _, msg = await _own_message(db, bot, params)
    await message_service.delete_message(db, msg.id, await _bot_user(db, bot))
    return True


async def m_send_chat_action(db, bot, params, files):
    chat, _ = await _chat_for(db, bot, params)
    me = await _bot_user(db, bot)
    await manager.send_to_users(
        await chat_service.member_ids(db, chat.id), "typing",
        {"chat_id": chat.id, "user_id": me.id, "display_name": me.display_name}, exclude=me.id,
    )
    return True


async def m_get_chat(db, bot, params, files):
    chat, _ = await _chat_for(db, bot, params)
    obj = await bots.chat_object(db, chat, bot.user_id)
    if chat.type != ChatType.PRIVATE and chat.description:
        obj["description"] = chat.description
    return obj


async def m_answer_callback(db, bot, params, files):
    await bots.answer_callback(bot, str(params.get("callback_query_id") or ""), params.get("text"),
                               _bool(params, "show_alert"), params.get("url"))
    return True


async def m_set_commands(db, bot, params, files):
    bot.commands = json.dumps(bots.clean_commands(params.get("commands", [])))
    await db.commit()
    return True


async def m_get_commands(db, bot, params, files):
    return bots.load_commands(bot)


async def m_delete_commands(db, bot, params, files):
    bot.commands = "[]"
    await db.commit()
    return True


async def m_set_description(db, bot, params, files):
    bot.description = str(params.get("description") or "")[:512]
    await db.commit()
    return True


async def m_get_description(db, bot, params, files):
    return {"description": bot.description}


async def m_set_short_description(db, bot, params, files):
    me = await _bot_user(db, bot)
    me.bio = str(params.get("short_description") or "")[:120]
    await db.commit()
    return True


async def m_set_webhook(db, bot, params, files):
    url = str(params.get("url") or "").strip()
    if not url:
        return await m_delete_webhook(db, bot, params, files)
    await bots.check_webhook_url(url)
    secret = params.get("secret_token")
    if secret is not None and not re.fullmatch(r"[A-Za-z0-9_-]{1,256}", str(secret)):
        raise BotApiError(400, "Bad Request: secret token contains unallowed characters")
    if _bool(params, "drop_pending_updates"):
        await db.execute(BotUpdate.__table__.delete().where(BotUpdate.bot_id == bot.user_id))
    bot.webhook_url = url
    bot.webhook_secret = str(secret) if secret else None
    bot.webhook_error = None
    await db.commit()
    return True


async def m_delete_webhook(db, bot, params, files):
    if _bool(params, "drop_pending_updates"):
        await db.execute(BotUpdate.__table__.delete().where(BotUpdate.bot_id == bot.user_id))
    bot.webhook_url = None
    bot.webhook_secret = None
    bot.webhook_error = None
    await db.commit()
    return True


async def m_webhook_info(db, bot, params, files):
    from sqlalchemy import func

    pending = (await db.execute(select(func.count(BotUpdate.id)).where(BotUpdate.bot_id == bot.user_id))).scalar_one()
    info = {"url": bot.webhook_url or "", "has_custom_certificate": False, "pending_update_count": pending}
    if bot.webhook_error:
        info["last_error_message"] = bot.webhook_error
    return info


async def m_leave_chat(db, bot, params, files):
    from app.routers.chats import leave_group

    chat, _ = await _chat_for(db, bot, params)
    if chat.type == ChatType.PRIVATE:
        raise BotApiError(400, "Bad Request: can't leave a private chat")
    await leave_group(chat.id, db, await _bot_user(db, bot))
    return True


async def m_log_out(db, bot, params, files):
    return True


METHODS = {
    "getme": m_get_me,
    "getupdates": m_get_updates,
    "sendmessage": m_send_message,
    "sendphoto": _file_method("photo"),
    "senddocument": _file_method("document"),
    "sendvideo": _file_method("video"),
    "sendaudio": _file_method("audio"),
    "sendvoice": _file_method("voice"),
    "sendanimation": _file_method("animation"),
    "sendvideonote": _file_method("video_note"),
    "editmessagetext": m_edit_text,
    "editmessagecaption": m_edit_text,
    "editmessagereplymarkup": m_edit_markup,
    "deletemessage": m_delete_message,
    "sendchataction": m_send_chat_action,
    "getchat": m_get_chat,
    "answercallbackquery": m_answer_callback,
    "setmycommands": m_set_commands,
    "getmycommands": m_get_commands,
    "deletemycommands": m_delete_commands,
    "setmydescription": m_set_description,
    "getmydescription": m_get_description,
    "setmyshortdescription": m_set_short_description,
    "setwebhook": m_set_webhook,
    "deletewebhook": m_delete_webhook,
    "getwebhookinfo": m_webhook_info,
    "leavechat": m_leave_chat,
    "logout": m_log_out,
    "close": m_log_out,
}


@router.api_route("/bot{token:bottoken}/{method}", methods=["GET", "POST"], include_in_schema=False)
async def bot_method(token: str, method: str, request: Request, db: DbSession):
    bot = await bots.bot_from_token(db, token)
    if bot is None:
        return _fail(401, "Unauthorized")
    handler = METHODS.get(method.lower())
    if handler is None:
        return _fail(404, "Not Found: method not found")
    params: dict[str, Any] = dict(request.query_params)
    files: dict[str, UploadFile] = {}
    ctype = request.headers.get("content-type", "")
    try:
        if "application/json" in ctype:
            body = await request.json()
            if isinstance(body, dict):
                params.update(body)
        elif "multipart/form-data" in ctype or "application/x-www-form-urlencoded" in ctype:
            form = await request.form()
            for key, value in form.multi_items():
                if isinstance(value, UploadFile):
                    files[key] = value
                else:
                    params[key] = value
    except ValueError:
        return _fail(400, "Bad Request: can't parse request body")
    try:
        result = await handler(db, bot, params, files)
    except BotApiError as e:
        await db.rollback()
        return _fail(e.code, e.description)
    except HTTPException as e:
        await db.rollback()
        code = e.status_code if e.status_code in (400, 403, 404, 413) else 400
        return _fail(code, f"{'Forbidden' if code == 403 else 'Bad Request'}: {e.detail}")
    return {"ok": True, "result": result}


# --- endpoints for people using bots -------------------------------------------

class BotInfo(BaseModel):
    user_id: int
    description: str
    about: str
    commands: list[dict]


class ChatBotCommand(BaseModel):
    command: str
    description: str
    bot_id: int
    bot_username: str | None


class ButtonPress(BaseModel):
    data: str = Field(min_length=1, max_length=64)


@user_router.get("/bots/botfather", response_model=UserOut)
async def botfather_user(db: DbSession, user: CurrentUser) -> UserOut:
    return user_out(await ensure_botfather(db))


@user_router.get("/bots/{user_id}", response_model=BotInfo)
async def bot_info(user_id: int, db: DbSession, user: CurrentUser) -> BotInfo:
    bot = await db.get(Bot, user_id)
    bot_user = await db.get(User, user_id)
    if bot is None or bot_user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bot not found")
    return BotInfo(user_id=user_id, description=bot.description, about=bot_user.bio or "", commands=bots.load_commands(bot))


@user_router.get("/chats/{chat_id}/bot-commands", response_model=list[ChatBotCommand])
async def chat_bot_commands(chat_id: int, db: DbSession, user: CurrentUser) -> list[ChatBotCommand]:
    await chat_service.require_member(db, chat_id, user.id)
    rows = (await db.execute(
        select(User, Bot).join(ChatMember, ChatMember.user_id == User.id).join(Bot, Bot.user_id == User.id)
        .where(ChatMember.chat_id == chat_id).order_by(User.id)
    )).all()
    return [
        ChatBotCommand(command=c["command"], description=c["description"], bot_id=u.id, bot_username=u.username)
        for u, b in rows for c in bots.load_commands(b)
    ]


@user_router.post("/messages/{message_id}/callback")
async def press_button(message_id: int, data: ButtonPress, db: DbSession, user: CurrentUser) -> dict:
    return {"query_id": await bots.press_button(db, user, message_id, data.data)}
