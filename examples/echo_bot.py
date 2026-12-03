"""A tiny Chatgram bot using only the Python standard library.

1. Open BotFather in Chatgram (Settings -> Bots, or search @botfather), send /newbot and copy the token.
2. Run:  CHATGRAM_URL=http://localhost:8000 BOT_TOKEN=123:abc python examples/echo_bot.py
   (with Docker, use the frontend address, e.g. http://localhost:3000)

It answers /start with a keyboard, echoes text and counts button presses.
"""

import json
import os
import sys
import time
import urllib.error
import urllib.request

BASE = os.environ.get("CHATGRAM_URL", "http://localhost:8000").rstrip("/")
TOKEN = os.environ.get("BOT_TOKEN", "")
if not TOKEN:
    sys.exit("Set BOT_TOKEN (get one from @botfather)")
API = f"{BASE}/api/bot{TOKEN}/"


def call(method: str, **params):
    req = urllib.request.Request(API + method, data=json.dumps(params).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            body = json.load(r)
    except urllib.error.HTTPError as e:
        body = json.load(e)
    if not body.get("ok"):
        raise RuntimeError(body.get("description"))
    return body["result"]


def keyboard(likes: int):
    return {"inline_keyboard": [[
        {"text": f"👍 {likes}", "callback_data": f"like:{likes}"},
        {"text": "Chatgram on GitHub", "url": "https://github.com/sincerelyshohrux/Telegram-"},
    ]]}


def handle(update: dict) -> None:
    if "message" in update:
        msg = update["message"]
        chat_id = msg["chat"]["id"]
        text = msg.get("text", "")
        call("sendChatAction", chat_id=chat_id, action="typing")
        if text.startswith("/start"):
            call("sendMessage", chat_id=chat_id, reply_markup=keyboard(0),
                 text=f"Hi **{msg['from']['first_name']}**! I repeat what you write. Press the button too.")
        elif text.startswith("/help"):
            call("sendMessage", chat_id=chat_id, text="/start - say hello\n/help - this message")
        elif text:
            call("sendMessage", chat_id=chat_id, text=text, reply_to_message_id=msg["message_id"])
        else:
            call("sendMessage", chat_id=chat_id, text="Nice file! I can only echo text though.")
    elif "callback_query" in update:
        q = update["callback_query"]
        likes = int(q["data"].split(":")[1]) + 1
        call("editMessageReplyMarkup", chat_id=q["message"]["chat"]["id"],
             message_id=q["message"]["message_id"], reply_markup=keyboard(likes))
        call("answerCallbackQuery", callback_query_id=q["id"], text="Thanks for the like!")


def main() -> None:
    me = call("getMe")
    call("deleteWebhook")
    call("setMyCommands", commands=[{"command": "start", "description": "Say hello"},
                                    {"command": "help", "description": "What I can do"}])
    print(f"@{me['username']} is running. Ctrl+C to stop.")
    offset = None
    while True:
        try:
            updates = call("getUpdates", offset=offset, timeout=30)
        except (OSError, RuntimeError) as e:
            print("error:", e)
            time.sleep(3)
            continue
        for u in updates:
            offset = u["update_id"] + 1
            try:
                handle(u)
            except RuntimeError as e:
                print("error:", e)


if __name__ == "__main__":
    main()
