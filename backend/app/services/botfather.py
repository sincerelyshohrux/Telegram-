"""BotFather: the built-in bot that creates and manages other bots, through a chat."""

import json
import secrets

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Bot, Chat, ChatMember, ChatType, User
from app.schemas import MessageOut
from app.schemas.user import normalize_username
from app.services.bots import (
    BOTFATHER_USERNAME,
    BotApiError,
    clean_commands,
    hash_secret,
    load_commands,
    new_token,
)

MAX_BOTS_PER_USER = 20
DELETE_CONFIRM = "yes, i am totally sure."

HELP = """I can help you create and manage Chatgram bots.

You can control me by sending these commands:

/newbot - create a new bot
/mybots - list your bots

**Edit bots**
/setname - change a bot's name
/setdescription - change the "What can this bot do?" text
/setabouttext - change the bot's bio
/setcommands - change the list of commands
/token - generate a new token
/deletebot - delete a bot

/cancel - stop the current operation"""

ACTIONS = {
    "/setname": "change its name",
    "/setdescription": "change its description",
    "/setabouttext": "change its about text",
    "/setcommands": "change its commands",
    "/token": "generate a new token",
    "/deletebot": "delete it",
}

# user id -> {"cmd": ..., "step": ..., "bot_id": ..., "name": ...}. In memory: a restart
# just forgets a half-finished dialog, like a timed-out one in Telegram.
_state: dict[int, dict] = {}


def reset() -> None:
    _state.clear()


async def ensure_botfather(db: AsyncSession) -> User:
    user = (await db.execute(select(User).where(User.username == BOTFATHER_USERNAME))).scalar_one_or_none()
    if user is not None:
        return user
    user = User(
        phone="bot:botfather", username=BOTFATHER_USERNAME, is_bot=True,
        bio="The one bot to create and manage all the other bots.",
    )
    user.set_name("BotFather")
    db.add(user)
    await db.flush()
    db.add(Bot(
        user_id=user.id, owner_id=None, token_hash=hash_secret(secrets.token_urlsafe(32)),
        description="BotFather creates new bots and manages the ones you already have.\n\nSend /newbot to get started.",
        commands=json.dumps([
            {"command": "newbot", "description": "Create a new bot"},
            {"command": "mybots", "description": "List your bots"},
            {"command": "token", "description": "Generate a new token"},
            {"command": "setcommands", "description": "Change bot commands"},
            {"command": "help", "description": "All commands"},
            {"command": "cancel", "description": "Stop the current operation"},
        ]),
    ))
    await db.commit()
    return user


async def _reply(db: AsyncSession, bf: User, chat: Chat, text: str, keyboard: list[list[dict]] | None = None) -> None:
    from app.services.message_service import create_message

    membership = (await db.execute(
        select(ChatMember).where(ChatMember.chat_id == chat.id, ChatMember.user_id == bf.id)
    )).scalar_one()
    await create_message(
        db, chat_id=chat.id, sender=bf, membership=membership, text=text,
        reply_markup=json.dumps({"inline_keyboard": keyboard}) if keyboard else None,
    )


async def _my_bots(db: AsyncSession, owner_id: int) -> list[User]:
    res = await db.execute(
        select(User).join(Bot, Bot.user_id == User.id).where(Bot.owner_id == owner_id).order_by(User.id)
    )
    return list(res.scalars().all())


def _bot_keyboard(bots: list[User]) -> list[list[dict]]:
    buttons = [{"text": f"@{b.username}", "callback_data": f"@{b.username}"} for b in bots]
    return [buttons[i:i + 2] for i in range(0, len(buttons), 2)]


async def handle(db: AsyncSession, bf: User, sender: User, chat: Chat, text: str, out: MessageOut | None) -> None:
    if chat.type != ChatType.PRIVATE:
        return
    text = text.strip()
    if not text:
        if out is not None and out.file_type:
            await _reply(db, bf, chat, "I only understand text. Send /help to see what I can do.")
        return
    if text.startswith("/"):
        cmd = text.split()[0].split("@")[0].lower()
        _state.pop(sender.id, None)
        await _command(db, bf, sender, chat, cmd)
        return
    state = _state.get(sender.id)
    if state is None:
        await _reply(db, bf, chat, "Unrecognized command. Say what? Send /help to see what I can do.")
        return
    await _continue(db, bf, sender, chat, state, text)


async def _command(db: AsyncSession, bf: User, sender: User, chat: Chat, cmd: str) -> None:
    if cmd in ("/start", "/help"):
        await _reply(db, bf, chat, HELP)
    elif cmd == "/cancel":
        await _reply(db, bf, chat, "OK, the command was cancelled. Anything else I can do for you?\n\nSend /help for a list of commands.")
    elif cmd == "/newbot":
        count = (await db.execute(select(func.count(Bot.user_id)).where(Bot.owner_id == sender.id))).scalar_one()
        if count >= MAX_BOTS_PER_USER:
            await _reply(db, bf, chat, f"That I cannot do. You can have up to {MAX_BOTS_PER_USER} bots; delete one with /deletebot first.")
            return
        _state[sender.id] = {"cmd": cmd, "step": "name"}
        await _reply(db, bf, chat, "Alright, a new bot. How are we going to call it? Please choose a name for your bot.")
    elif cmd == "/mybots":
        bots = await _my_bots(db, sender.id)
        if not bots:
            await _reply(db, bf, chat, "You have no bots yet. Use /newbot to create one.")
            return
        lines = "\n".join(f"@{b.username} — {b.display_name}" for b in bots)
        await _reply(db, bf, chat, f"Your bots:\n\n{lines}\n\nUse /setcommands, /setdescription or /token to change one.")
    elif cmd in ACTIONS:
        bots = await _my_bots(db, sender.id)
        if not bots:
            await _reply(db, bf, chat, "You have no bots yet. Use /newbot to create one.")
            return
        _state[sender.id] = {"cmd": cmd, "step": "pick"}
        await _reply(db, bf, chat, f"Choose a bot to {ACTIONS[cmd]}.", _bot_keyboard(bots))
    else:
        await _reply(db, bf, chat, "Unrecognized command. Say what? Send /help to see what I can do.")


async def _continue(db: AsyncSession, bf: User, sender: User, chat: Chat, state: dict, text: str) -> None:
    cmd, step = state["cmd"], state["step"]
    if cmd == "/newbot":
        if step == "name":
            name = " ".join(text.split())[:64]
            state.update(step="username", name=name)
            await _reply(db, bf, chat,
                         "Good. Now let's choose a username for your bot. It must end in `bot`. "
                         "Like this, for example: TetrisBot or tetris_bot.")
            return
        try:
            username = normalize_username(text)
        except ValueError as e:
            await _reply(db, bf, chat, f"Sorry, this username is invalid. {e}.")
            return
        if not username.endswith("bot"):
            await _reply(db, bf, chat, "Sorry, the username must end in 'bot'. E.g. 'Tetris_bot' or 'Tetrisbot'.")
            return
        taken = (await db.execute(select(User.id).where(User.username == username))).first()
        if taken:
            await _reply(db, bf, chat, "Sorry, this username is already taken. Please try something different.")
            return
        user = User(phone=f"bot:{secrets.token_hex(8)}", username=username, is_bot=True)
        user.set_name(state["name"])
        db.add(user)
        await db.flush()
        token, token_hash = new_token(user.id)
        db.add(Bot(user_id=user.id, owner_id=sender.id, token_hash=token_hash))
        await db.commit()
        _state.pop(sender.id, None)
        await _reply(db, bf, chat,
                     f"Done! Congratulations on your new bot. You will find it at @{username}. "
                     "You can now add a description, about section and commands for your bot, see /help.\n\n"
                     f"Use this token to access the HTTP API:\n`{token}`\n"
                     "Keep your token **secure** and **store it safely**, it can be used by anyone to control your bot.\n\n"
                     f"Requests go to `/api/bot<token>/<method>` on this server, e.g. `/api/bot{token.split(':')[0]}:…/getMe`.")
        return

    if step == "pick":
        name = text.lstrip("@").lower()
        bot_user = next((b for b in await _my_bots(db, sender.id) if b.username == name), None)
        if bot_user is None:
            await _reply(db, bf, chat, "Invalid bot selected. Pick one of your bots, or /cancel.")
            return
        state.update(bot_id=bot_user.id)
        if cmd == "/token":
            bot = await db.get(Bot, bot_user.id)
            token, bot.token_hash = new_token(bot_user.id)
            await db.commit()
            _state.pop(sender.id, None)
            await _reply(db, bf, chat, f"Your new token for @{bot_user.username} is:\n`{token}`\n\nThe old token stopped working.")
            return
        state["step"] = "value"
        prompts = {
            "/setname": f"OK. Send me the new name for @{bot_user.username}.",
            "/setdescription": f"OK. Send me the new description for @{bot_user.username}. People see it in the chat "
                               "before they start the bot (what can this bot do?). Send /empty to clear it.",
            "/setabouttext": f"OK. Send me the new 'About' text for @{bot_user.username} (up to 120 characters). "
                             "Send /empty to clear it.",
            "/setcommands": f"OK. Send me a list of commands for @{bot_user.username}, one per line, like this:\n\n"
                            "command1 - Description\ncommand2 - Another description\n\nSend /empty to clear the list.",
            "/deletebot": f"You are about to delete @{bot_user.username}. Is that correct?\n\n"
                          "Send 'Yes, I am totally sure.' to confirm.",
        }
        await _reply(db, bf, chat, prompts[cmd])
        return

    bot_user = await db.get(User, state["bot_id"])
    bot = await db.get(Bot, state["bot_id"])
    if bot_user is None or bot is None or bot.owner_id != sender.id:
        _state.pop(sender.id, None)
        await _reply(db, bf, chat, "That bot doesn't exist anymore.")
        return
    empty = text.lower() == "/empty"
    if cmd == "/setname":
        bot_user.set_name(" ".join(text.split())[:64])
        done = "Success! Name updated."
    elif cmd == "/setdescription":
        bot.description = "" if empty else text[:512]
        done = "Success! Description updated."
    elif cmd == "/setabouttext":
        bot_user.bio = "" if empty else " ".join(text.split())[:120]
        done = "Success! About section updated."
    elif cmd == "/setcommands":
        items = []
        if not empty:
            for line in text.splitlines():
                if not line.strip():
                    continue
                command, _, desc = line.partition("-")
                items.append({"command": command.strip(), "description": desc.strip()})
        try:
            bot.commands = json.dumps(clean_commands(items))
        except BotApiError as e:
            await _reply(db, bf, chat, f"Sorry, the list is invalid: {e.description.removeprefix('Bad Request: ')}. Try again or /cancel.")
            return
        done = "Success! Command list updated." if items else "Success! Command list cleared."
    elif cmd == "/deletebot":
        if text.lower() != DELETE_CONFIRM:
            await _reply(db, bf, chat, "Please send exactly 'Yes, I am totally sure.' to confirm, or /cancel.")
            return
        username = bot_user.username
        await db.delete(bot)
        await db.delete(bot_user)
        await db.commit()
        _state.pop(sender.id, None)
        await _reply(db, bf, chat, f"Done! The bot @{username} is gone. /help")
        return
    else:  # pragma: no cover
        return
    await db.commit()
    _state.pop(sender.id, None)
    await _reply(db, bf, chat, f"{done} /help")


def commands_of(bot: Bot) -> list[dict]:
    return load_commands(bot)
