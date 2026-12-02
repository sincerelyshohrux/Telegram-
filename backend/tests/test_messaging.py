PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def open_private(client, a, b):
    r = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"])
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def send(client, user, chat_id, text, **extra):
    r = client.post(f"/api/chats/{chat_id}/messages", json={"text": text, **extra}, headers=user["headers"])
    assert r.status_code == 201, r.text
    return r.json()


def test_private_chat_is_unique_per_pair(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    first = open_private(client, a, b)
    second = open_private(client, b, a)
    assert first == second
    r = client.post("/api/chats/private", json={"user_id": a["id"]}, headers=a["headers"])
    assert r.status_code == 400


def test_send_and_list_with_unread_and_read(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat_id = open_private(client, a, b)
    m1 = send(client, a, chat_id, "hello")
    send(client, a, chat_id, "how are you?")

    chats_b = client.get("/api/chats", headers=b["headers"]).json()
    assert chats_b[0]["id"] == chat_id
    assert chats_b[0]["unread_count"] == 2
    assert chats_b[0]["title"] == "Alice"
    assert chats_b[0]["last_message"]["text"] == "how are you?"

    r = client.post(f"/api/chats/{chat_id}/read", json={"message_id": m1["id"]}, headers=b["headers"])
    assert r.json()["unread_count"] == 1
    chats_a = client.get("/api/chats", headers=a["headers"]).json()
    assert chats_a[0]["others_read_up_to"] == m1["id"]
    assert chats_a[0]["unread_count"] == 0


def test_non_member_cannot_read_or_write(client, make_user):
    a, b, c = make_user("alice"), make_user("bob"), make_user("eve")
    chat_id = open_private(client, a, b)
    send(client, a, chat_id, "secret")
    assert client.get(f"/api/chats/{chat_id}/messages", headers=c["headers"]).status_code == 403
    r = client.post(f"/api/chats/{chat_id}/messages", json={"text": "hi"}, headers=c["headers"])
    assert r.status_code == 403
    assert client.get(f"/api/chats/{chat_id}", headers=c["headers"]).status_code == 403


def test_cursor_pagination(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat_id = open_private(client, a, b)
    ids = [send(client, a, chat_id, f"m{i}")["id"] for i in range(25)]

    page1 = client.get(f"/api/chats/{chat_id}/messages", params={"limit": 10}, headers=b["headers"]).json()
    assert [m["id"] for m in page1["items"]] == ids[-10:]
    assert page1["has_more"] is True
    page2 = client.get(
        f"/api/chats/{chat_id}/messages",
        params={"limit": 10, "before_id": page1["next_cursor"]},
        headers=b["headers"],
    ).json()
    assert [m["id"] for m in page2["items"]] == ids[5:15]
    page3 = client.get(
        f"/api/chats/{chat_id}/messages",
        params={"limit": 10, "before_id": page2["next_cursor"]},
        headers=b["headers"],
    ).json()
    assert [m["id"] for m in page3["items"]] == ids[:5]
    assert page3["has_more"] is False
    assert page3["next_cursor"] is None


def test_reply_edit_delete(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat_id = open_private(client, a, b)
    orig = send(client, a, chat_id, "question?")
    reply = send(client, b, chat_id, "answer", reply_to_id=orig["id"])
    assert reply["reply_to"]["id"] == orig["id"]
    assert reply["reply_to"]["text"] == "question?"

    # only the author may edit/delete
    assert client.patch(f"/api/messages/{orig['id']}", json={"text": "x"}, headers=b["headers"]).status_code == 403
    edited = client.patch(f"/api/messages/{orig['id']}", json={"text": "question!"}, headers=a["headers"])
    assert edited.status_code == 200
    assert edited.json()["edited_at"] is not None
    assert client.patch(f"/api/messages/{orig['id']}", json={"text": "  "}, headers=a["headers"]).status_code == 400

    assert client.delete(f"/api/messages/{orig['id']}", headers=b["headers"]).status_code == 403
    assert client.delete(f"/api/messages/{orig['id']}", headers=a["headers"]).status_code == 204
    items = client.get(f"/api/chats/{chat_id}/messages", headers=b["headers"]).json()["items"]
    assert [m["id"] for m in items] == [reply["id"]]
    assert items[0]["reply_to"]["deleted"] is True
    # cannot reply to a deleted message
    r = client.post(
        f"/api/chats/{chat_id}/messages", json={"text": "x", "reply_to_id": orig["id"]}, headers=b["headers"]
    )
    assert r.status_code == 400


def test_empty_message_rejected(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat_id = open_private(client, a, b)
    r = client.post(f"/api/chats/{chat_id}/messages", json={"text": "   "}, headers=a["headers"])
    assert r.status_code == 422


def test_search_messages(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat_id = open_private(client, a, b)
    send(client, a, chat_id, "Meet at the PARK at 5")
    send(client, b, chat_id, "ok")
    send(client, b, chat_id, "100% sure")
    res = client.get(f"/api/chats/{chat_id}/messages/search", params={"q": "park"}, headers=b["headers"]).json()
    assert [m["text"] for m in res] == ["Meet at the PARK at 5"]
    res = client.get(f"/api/chats/{chat_id}/messages/search", params={"q": "%"}, headers=b["headers"]).json()
    assert [m["text"] for m in res] == ["100% sure"]


def test_file_and_image_upload(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat_id = open_private(client, a, b)
    img = client.post(
        f"/api/chats/{chat_id}/files",
        files={"file": ("pic.png", PNG, "image/png")},
        data={"text": "look"},
        headers=a["headers"],
    )
    assert img.status_code == 201, img.text
    assert img.json()["file_type"] == "image"
    assert img.json()["text"] == "look"

    doc = client.post(
        f"/api/chats/{chat_id}/files",
        files={"file": ("report.pdf", b"%PDF-1.4 data", "application/pdf")},
        headers=a["headers"],
    )
    assert doc.status_code == 201
    body = doc.json()
    assert body["file_type"] == "file" and body["file_name"] == "report.pdf"

    dl = client.get(f"/api/messages/{body['id']}/download", headers=b["headers"])
    assert dl.status_code == 200
    assert dl.content == b"%PDF-1.4 data"
    assert "report.pdf" in dl.headers["content-disposition"]


def test_file_too_large(client, make_user, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "MAX_UPLOAD_SIZE_MB", 1)
    a, b = make_user("alice"), make_user("bob")
    chat_id = open_private(client, a, b)
    big = b"x" * (1024 * 1024 + 10)
    r = client.post(
        f"/api/chats/{chat_id}/files", files={"file": ("big.bin", big, "application/octet-stream")}, headers=a["headers"]
    )
    assert r.status_code == 413


def test_groups(client, make_user):
    a, b, c = make_user("alice"), make_user("bob"), make_user("carl")
    r = client.post("/api/chats/group", json={"title": "Friends", "member_ids": [b["id"]]}, headers=a["headers"])
    assert r.status_code == 201
    group = r.json()
    gid = group["id"]
    assert group["my_role"] == "admin"
    assert len(group["members"]) == 2

    # members cannot manage the group
    assert client.post(f"/api/chats/{gid}/members", json={"user_ids": [c["id"]]}, headers=b["headers"]).status_code == 403
    r = client.post(f"/api/chats/{gid}/members", json={"user_ids": [c["id"]]}, headers=a["headers"])
    assert len(r.json()["members"]) == 3

    send(client, c, gid, "hi all")
    r = client.patch(f"/api/chats/{gid}", json={"title": "Best friends"}, headers=a["headers"])
    assert r.json()["title"] == "Best friends"

    r = client.patch(f"/api/chats/{gid}/members/{b['id']}", json={"role": "admin"}, headers=a["headers"])
    assert {m["user"]["id"]: m["role"] for m in r.json()["members"]}[b["id"]] == "admin"

    r = client.delete(f"/api/chats/{gid}/members/{c['id']}", headers=b["headers"])
    assert r.status_code == 200
    assert client.get(f"/api/chats/{gid}/messages", headers=c["headers"]).status_code == 403

    # last admin leaving promotes someone else
    client.patch(f"/api/chats/{gid}/members/{b['id']}", json={"role": "member"}, headers=a["headers"])
    assert client.post(f"/api/chats/{gid}/leave", headers=a["headers"]).status_code == 204
    chat_b = client.get(f"/api/chats/{gid}", headers=b["headers"]).json()
    assert chat_b["my_role"] == "admin"
    assert len(chat_b["members"]) == 1


def test_websocket_events(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat_id = open_private(client, a, b)

    bad = client.websocket_connect("/ws?token=nope")
    try:
        with bad as ws:
            ws.receive_json()
        raise AssertionError("should have been rejected")
    except Exception as e:  # starlette raises WebSocketDisconnect with the close code
        assert getattr(e, "code", None) == 4401

    with client.websocket_connect(f"/ws?token={b['access']}") as ws_b:
        assert ws_b.receive_json()["type"] == "connected"
        assert ws_b.receive_json()["type"] == "user_online"  # own presence

        with client.websocket_connect(f"/ws?token={a['access']}") as ws_a:
            assert ws_a.receive_json()["type"] == "connected"
            assert ws_b.receive_json() == {
                "type": "user_online",
                "data": {"user_id": a["id"], "is_online": True, "last_seen_at": None},
            }
            ws_a.receive_json()  # own presence

            ws_a.send_json({"type": "typing", "data": {"chat_id": chat_id}})
            ev = ws_b.receive_json()
            assert ev["type"] == "typing" and ev["data"]["user_id"] == a["id"]

            msg = send(client, a, chat_id, "realtime!")
            ev = ws_b.receive_json()
            assert ev["type"] == "message_new"
            assert ev["data"]["message"]["id"] == msg["id"]

            client.patch(f"/api/messages/{msg['id']}", json={"text": "edited"}, headers=a["headers"])
            ev = ws_b.receive_json()
            assert ev["type"] == "message_edited" and ev["data"]["message"]["text"] == "edited"

            client.post(f"/api/chats/{chat_id}/read", json={"message_id": msg["id"]}, headers=b["headers"])
            ev = ws_b.receive_json()
            assert ev["type"] == "messages_read" and ev["data"]["last_read_message_id"] == msg["id"]

            client.delete(f"/api/messages/{msg['id']}", headers=a["headers"])
            ev = ws_b.receive_json()
            assert ev == {"type": "message_deleted", "data": {"chat_id": chat_id, "message_id": msg["id"]}}

            ws_b.send_json({"type": "ping"})
            assert ws_b.receive_json()["type"] == "pong"
        # Note: the "user_offline" event can't be asserted here because Starlette's
        # TestClient cancels the server task right after closing the socket.


def test_ws_typing_ignored_for_non_member(client, make_user):
    a, b, c = make_user("alice"), make_user("bob"), make_user("eve")
    chat_id = open_private(client, a, b)
    with client.websocket_connect(f"/ws?token={c['access']}") as ws_c:
        ws_c.receive_json()
        ws_c.receive_json()
        ws_c.send_json({"type": "typing", "data": {"chat_id": chat_id}})
        ws_c.send_json({"type": "ping"})
        assert ws_c.receive_json()["type"] == "pong"
