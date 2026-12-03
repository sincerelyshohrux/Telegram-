PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def test_default_set_and_sending_a_sticker(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    sets = client.get("/api/stickers/sets", headers=a["headers"]).json()
    assert sets[0]["is_default"] and sets[0]["title"] == "Chatty"
    sticker = sets[0]["stickers"][0]
    assert sticker["url"].startswith("/stickers/chatty/")

    chat_id = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    r = client.post(f"/api/chats/{chat_id}/messages", json={"sticker_id": sticker["id"], "text": "ignored"}, headers=a["headers"])
    assert r.status_code == 201
    msg = r.json()
    assert msg["file_type"] == "sticker" and msg["sticker_id"] == sticker["id"]
    assert msg["file_url"] == sticker["url"] and msg["file_name"] == sticker["emoji"] and msg["text"] == ""
    # stickers can't be edited
    assert client.patch(f"/api/messages/{msg['id']}", json={"text": "x"}, headers=a["headers"]).status_code == 400
    # empty message without sticker is still rejected
    assert client.post(f"/api/chats/{chat_id}/messages", json={"text": " "}, headers=a["headers"]).status_code == 422
    assert client.post(f"/api/chats/{chat_id}/messages", json={"sticker_id": 99999}, headers=a["headers"]).status_code == 404
    # only one default set is created
    assert len([s for s in client.get("/api/stickers/sets", headers=b["headers"]).json() if s["is_default"]]) == 1


def test_own_sticker_sets(client, make_user):
    a, b = make_user("carl"), make_user("dina")
    s = client.post("/api/stickers/sets", json={"title": "My cats"}, headers=a["headers"]).json()
    assert s["is_mine"] and s["installed"] and s["stickers"] == []

    bad = client.post(f"/api/stickers/sets/{s['id']}/stickers", files={"file": ("x.txt", b"hello", "text/plain")}, headers=a["headers"])
    assert bad.status_code == 400
    s = client.post(
        f"/api/stickers/sets/{s['id']}/stickers", files={"file": ("cat.png", PNG, "image/png")}, data={"emoji": "😺"}, headers=a["headers"]
    ).json()
    assert len(s["stickers"]) == 1 and s["stickers"][0]["emoji"] == "😺"
    sticker_id = s["stickers"][0]["id"]

    # others can't edit it, but can view and add it
    assert client.post(f"/api/stickers/sets/{s['id']}/stickers", files={"file": ("c.png", PNG, "image/png")}, headers=b["headers"]).status_code == 403
    seen = client.get(f"/api/stickers/by-sticker/{sticker_id}", headers=b["headers"]).json()
    assert seen["installed"] is False and seen["is_mine"] is False
    assert client.post(f"/api/stickers/sets/{s['id']}/install", headers=b["headers"]).json()["installed"] is True
    assert [x["title"] for x in client.get("/api/stickers/sets", headers=b["headers"]).json()] == ["Chatty", "My cats"]
    # removing from your panel vs deleting your own set
    assert client.delete(f"/api/stickers/sets/{s['id']}", headers=b["headers"]).status_code == 204
    assert [x["title"] for x in client.get("/api/stickers/sets", headers=b["headers"]).json()] == ["Chatty"]
    assert client.get(f"/api/stickers/sets/{s['id']}", headers=a["headers"]).status_code == 200

    default_id = client.get("/api/stickers/sets", headers=a["headers"]).json()[0]["id"]
    assert client.delete(f"/api/stickers/sets/{default_id}", headers=a["headers"]).status_code == 400

    chat_id = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    msg = client.post(f"/api/chats/{chat_id}/messages", json={"sticker_id": sticker_id}, headers=a["headers"]).json()
    assert client.delete(f"/api/stickers/sets/{s['id']}", headers=a["headers"]).status_code == 204
    # the old message still shows the sticker image
    items = client.get(f"/api/chats/{chat_id}/messages", headers=b["headers"]).json()["items"]
    assert items[-1]["id"] == msg["id"] and items[-1]["file_url"] == msg["file_url"] and items[-1]["sticker_id"] is None
    assert client.get(msg["file_url"]).status_code == 200
