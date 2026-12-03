import re


def _history(client, chat_id, headers):
    return client.get(f"/api/chats/{chat_id}/messages", headers=headers).json()["items"]


def _say(client, chat_id, headers, text):
    r = client.post(f"/api/chats/{chat_id}/messages", json={"text": text}, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


def _last(client, chat_id, headers):
    return _history(client, chat_id, headers)[-1]


def _create_bot(client, user, name="Echo", username="echo_test_bot"):
    bf = client.get("/api/bots/botfather", headers=user["headers"]).json()
    assert bf["is_bot"] and bf["username"] == "botfather"
    chat = client.post("/api/chats/private", json={"user_id": bf["id"]}, headers=user["headers"]).json()
    _say(client, chat["id"], user["headers"], "/newbot")
    assert "choose a name" in _last(client, chat["id"], user["headers"])["text"]
    _say(client, chat["id"], user["headers"], name)
    _say(client, chat["id"], user["headers"], username)
    reply = _last(client, chat["id"], user["headers"])["text"]
    token = re.search(r"`(\d+:[\w-]+)`", reply).group(1)
    return chat, token


def api(client, token, method, **params):
    return client.post(f"/api/bot{token}/{method}", json=params)


def test_botfather_creates_bot_and_bot_api_round_trip(client, make_user):
    a = make_user("alice")
    bf_chat, token = _create_bot(client, a)

    # usernames must end in "bot"; taken names are refused
    _say(client, bf_chat["id"], a["headers"], "/newbot")
    _say(client, bf_chat["id"], a["headers"], "Other")
    _say(client, bf_chat["id"], a["headers"], "other_name")
    assert "must end in 'bot'" in _last(client, bf_chat["id"], a["headers"])["text"]
    _say(client, bf_chat["id"], a["headers"], "echo_test_bot")
    assert "already taken" in _last(client, bf_chat["id"], a["headers"])["text"]
    _say(client, bf_chat["id"], a["headers"], "/cancel")

    assert client.get(f"/api/bot{token.split(':')[0]}:wrongsecret/getMe").json() == {"ok": False, "error_code": 401, "description": "Unauthorized"}
    me = api(client, token, "getMe").json()
    assert me["ok"] and me["result"]["username"] == "echo_test_bot" and me["result"]["is_bot"] is True
    bot_id = me["result"]["id"]
    assert api(client, token, "nope").json()["error_code"] == 404

    # the user starts the bot
    chat = client.post("/api/chats/private", json={"user_id": bot_id}, headers=a["headers"]).json()
    _say(client, chat["id"], a["headers"], "/start")
    _say(client, chat["id"], a["headers"], "hello bot")
    ups = api(client, token, "getUpdates").json()["result"]
    assert [u["message"]["text"] for u in ups] == ["/start", "hello bot"]
    first = ups[0]["message"]
    assert first["chat"] == {"id": chat["id"], "type": "private", "first_name": "Alice"}
    assert first["from"]["id"] == a["id"] and first["entities"] == [{"type": "bot_command", "offset": 0, "length": 6}]
    # offset confirms earlier updates
    ups2 = api(client, token, "getUpdates", offset=ups[1]["update_id"]).json()["result"]
    assert [u["update_id"] for u in ups2] == [ups[1]["update_id"]]
    assert api(client, token, "getUpdates", offset=ups[1]["update_id"] + 1, timeout=0).json()["result"] == []

    # the bot answers with an inline keyboard
    kb = {"inline_keyboard": [[{"text": "Like", "callback_data": "like"}, {"text": "Site", "url": "https://example.com"}]]}
    sent = api(client, token, "sendMessage", chat_id=chat["id"], text="Hi **Alice**", reply_markup=kb,
               reply_to_message_id=first["message_id"]).json()
    assert sent["ok"], sent
    assert sent["result"]["reply_to_message"]["message_id"] == first["message_id"]
    msg = _last(client, chat["id"], a["headers"])
    assert msg["sender"]["is_bot"] and msg["reply_markup"] == kb
    bad = api(client, token, "sendMessage", chat_id=chat["id"], text="x",
              reply_markup={"inline_keyboard": [[{"text": "no action"}]]}).json()
    assert bad["ok"] is False and bad["error_code"] == 400
    # a chat the bot isn't in
    other = client.post("/api/chats/saved", headers=a["headers"]).json()
    assert api(client, token, "sendMessage", chat_id=other["id"], text="x").json()["description"] == "Bad Request: chat not found"

    # pressing the button -> callback_query -> answer goes to the user
    assert client.post(f"/api/messages/{msg['id']}/callback", json={"data": "nope"}, headers=a["headers"]).status_code == 400
    qid = client.post(f"/api/messages/{msg['id']}/callback", json={"data": "like"}, headers=a["headers"]).json()["query_id"]
    allu = api(client, token, "getUpdates", offset=ups[1]["update_id"] + 1).json()
    cq = allu["result"][-1]["callback_query"]
    assert cq["id"] == qid and cq["data"] == "like" and cq["from"]["id"] == a["id"] and cq["message"]["message_id"] == msg["id"]
    assert api(client, token, "answerCallbackQuery", callback_query_id=qid, text="Thanks!").json()["result"] is True
    assert api(client, token, "answerCallbackQuery", callback_query_id=qid).json()["ok"] is False

    # edit text and keyboard, then delete
    ed = api(client, token, "editMessageText", chat_id=chat["id"], message_id=msg["id"], text="Edited",
             reply_markup={"inline_keyboard": []}).json()
    assert ed["ok"] and ed["result"]["text"] == "Edited" and "reply_markup" not in ed["result"]
    assert api(client, token, "editMessageText", chat_id=chat["id"], message_id=msg["id"], text="Edited").json()["description"] == "Bad Request: message is not modified"
    assert api(client, token, "editMessageText", chat_id=chat["id"], message_id=first["message_id"], text="x").json()["description"] == "Bad Request: message can't be edited"
    assert api(client, token, "deleteMessage", chat_id=chat["id"], message_id=msg["id"]).json()["result"] is True

    # commands, visible to people in the chat
    assert api(client, token, "setMyCommands", commands=[{"command": "help", "description": "Help"}]).json()["result"]
    assert api(client, token, "setMyCommands", commands=[{"command": "Bad Cmd!", "description": "x"}]).json()["ok"] is False
    cmds = client.get(f"/api/chats/{chat['id']}/bot-commands", headers=a["headers"]).json()
    assert cmds == [{"command": "help", "description": "Help", "bot_id": bot_id, "bot_username": "echo_test_bot"}]
    info = client.get(f"/api/bots/{bot_id}", headers=a["headers"]).json()
    assert info["commands"][0]["command"] == "help"

    # photo upload via multipart
    r = client.post(f"/api/bot{token}/sendDocument", data={"chat_id": str(chat["id"]), "caption": "file"},
                    files={"document": ("a.txt", b"hello", "text/plain")}).json()
    assert r["ok"] and r["result"]["caption"] == "file" and r["result"]["document"]["file_name"] == "a.txt"


def test_bots_in_groups_only_see_commands_mentions_and_replies(client, make_user):
    a = make_user("alice")
    b = make_user("bob")
    _, token = _create_bot(client, a, "Group", "group_helper_bot")
    bot_id = api(client, token, "getMe").json()["result"]["id"]
    g = client.post("/api/chats/group", json={"title": "Team", "member_ids": [b["id"], bot_id]}, headers=a["headers"]).json()
    _say(client, g["id"], b["headers"], "just chatting")
    _say(client, g["id"], b["headers"], "/stats@group_helper_bot")
    _say(client, g["id"], b["headers"], "/stats@other_bot")
    _say(client, g["id"], b["headers"], "hey @group_helper_bot")
    ups = api(client, token, "getUpdates").json()["result"]
    assert [u["message"]["text"] for u in ups] == ["/stats@group_helper_bot", "hey @group_helper_bot"]
    assert ups[0]["message"]["chat"]["type"] == "group" and ups[0]["message"]["chat"]["title"] == "Team"
    sent = api(client, token, "sendMessage", chat_id=g["id"], text="pong").json()["result"]
    client.post(f"/api/chats/{g['id']}/messages", json={"text": "thanks", "reply_to_id": sent["message_id"]}, headers=b["headers"])
    ups = api(client, token, "getUpdates", offset=ups[-1]["update_id"] + 1).json()["result"]
    assert [u["message"]["text"] for u in ups] == ["thanks"]
    # leaving
    assert api(client, token, "leaveChat", chat_id=g["id"]).json()["result"] is True
    assert api(client, token, "sendMessage", chat_id=g["id"], text="x").json()["ok"] is False


def test_botfather_manage_and_delete(client, make_user):
    a = make_user("alice")
    b = make_user("bob")
    bf_chat, token = _create_bot(client, a, "Mgr", "manage_me_bot")
    h = a["headers"]
    _say(client, bf_chat["id"], h, "/mybots")
    assert "@manage_me_bot" in _last(client, bf_chat["id"], h)["text"]

    # picking a bot works by pressing the keyboard button
    _say(client, bf_chat["id"], h, "/setcommands")
    pick = _last(client, bf_chat["id"], h)
    assert pick["reply_markup"]["inline_keyboard"][0][0]["callback_data"] == "@manage_me_bot"
    client.post(f"/api/messages/{pick['id']}/callback", json={"data": "@manage_me_bot"}, headers=h)
    _say(client, bf_chat["id"], h, "start - Start the bot\nhelp - Get help")
    assert "Command list updated" in _last(client, bf_chat["id"], h)["text"]
    assert [c["command"] for c in api(client, token, "getMyCommands").json()["result"]] == ["start", "help"]

    _say(client, bf_chat["id"], h, "/setdescription")
    _say(client, bf_chat["id"], h, "manage_me_bot")
    _say(client, bf_chat["id"], h, "I manage things.")
    bot_id = api(client, token, "getMe").json()["result"]["id"]
    assert client.get(f"/api/bots/{bot_id}", headers=h).json()["description"] == "I manage things."

    # someone else can't pick it
    bob_bf = client.post("/api/chats/private", json={"user_id": client.get("/api/bots/botfather", headers=b["headers"]).json()["id"]}, headers=b["headers"]).json()
    _say(client, bob_bf["id"], b["headers"], "/token")
    assert "no bots" in _last(client, bob_bf["id"], b["headers"])["text"]

    # a new token invalidates the old one
    _say(client, bf_chat["id"], h, "/token")
    _say(client, bf_chat["id"], h, "@manage_me_bot")
    new = re.search(r"`(\d+:[\w-]+)`", _last(client, bf_chat["id"], h)["text"]).group(1)
    assert api(client, token, "getMe").status_code == 401
    assert api(client, new, "getMe").json()["ok"]

    _say(client, bf_chat["id"], h, "/deletebot")
    _say(client, bf_chat["id"], h, "manage_me_bot")
    _say(client, bf_chat["id"], h, "yes")
    assert "exactly" in _last(client, bf_chat["id"], h)["text"]
    _say(client, bf_chat["id"], h, "Yes, I am totally sure.")
    assert "is gone" in _last(client, bf_chat["id"], h)["text"]
    assert api(client, new, "getMe").status_code == 401


def test_webhooks(client, make_user, monkeypatch):
    from app.services import bots

    a = make_user("alice")
    _, token = _create_bot(client, a, "Hook", "hook_test_bot")
    bot_id = api(client, token, "getMe").json()["result"]["id"]
    assert api(client, token, "setWebhook", url="http://127.0.0.1:9000/hook").json()["ok"] is False  # private address
    monkeypatch.setattr(bots.settings, "BOT_WEBHOOK_ALLOW_PRIVATE", True)
    got = []

    async def fake_post(url, secret, body):
        got.append((url, secret, body))
        return 200

    monkeypatch.setattr(bots, "_post_webhook", fake_post)
    assert api(client, token, "setWebhook", url="http://127.0.0.1:9000/hook", secret_token="s3cret").json()["result"]
    assert api(client, token, "getUpdates").json()["error_code"] == 409
    chat = client.post("/api/chats/private", json={"user_id": bot_id}, headers=a["headers"]).json()
    _say(client, chat["id"], a["headers"], "/start")
    import time

    for _ in range(50):
        if got:
            break
        time.sleep(0.02)
    assert got and got[0][0] == "http://127.0.0.1:9000/hook" and got[0][1] == "s3cret"
    assert got[0][2]["message"]["text"] == "/start"
    info = api(client, token, "getWebhookInfo").json()["result"]
    assert info["url"].endswith("/hook") and info["pending_update_count"] == 0
    assert api(client, token, "deleteWebhook").json()["result"] is True
    assert api(client, token, "getUpdates").json()["result"] == []


def test_bots_cannot_log_in_or_be_called(client, make_user):
    a = make_user("alice")
    bf = client.get("/api/bots/botfather", headers=a["headers"]).json()
    assert bf["phone"] is None
    assert client.post("/api/auth/send-code", json={"phone": "bot:botfather"}).status_code == 422
