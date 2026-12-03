PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def _pair(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()
    return a, b, chat


def test_album(client, make_user):
    a, _, chat = _pair(client, make_user)
    files = [("files", (f"p{i}.png", PNG, "image/png")) for i in range(3)]
    r = client.post(f"/api/chats/{chat['id']}/album", files=files, data={"text": "Trip"}, headers=a["headers"])
    assert r.status_code == 201, r.text
    items = r.json()
    assert len(items) == 3 and len({m["album_id"] for m in items}) == 1 and items[0]["album_id"]
    assert [m["text"] for m in items] == ["Trip", "", ""]
    assert all(m["file_type"] == "image" for m in items)
    assert [m["silent"] for m in items] == [False, True, True]  # one notification

    # 1 item or a non-media file isn't an album
    one = client.post(f"/api/chats/{chat['id']}/album", files=files[:1], headers=a["headers"])
    assert one.status_code == 400
    mixed = files[:1] + [("files", ("a.txt", b"hello", "text/plain"))]
    assert client.post(f"/api/chats/{chat['id']}/album", files=mixed, headers=a["headers"]).status_code == 400
    hist = client.get(f"/api/chats/{chat['id']}/messages", headers=a["headers"]).json()["items"]
    assert len(hist) == 3  # failed uploads left nothing behind

    # forwarding keeps the album together (with a new id)
    saved = client.post("/api/chats/saved", headers=a["headers"]).json()
    fw = client.post("/api/messages/forward", json={"message_ids": [m["id"] for m in items], "to_chat_id": saved["id"]},
                     headers=a["headers"]).json()
    assert len({m["album_id"] for m in fw}) == 1 and fw[0]["album_id"] != items[0]["album_id"]


def test_bulk_delete(client, make_user):
    a, b, chat = _pair(client, make_user)
    mine = [client.post(f"/api/chats/{chat['id']}/messages", json={"text": f"m{i}"}, headers=a["headers"]).json()["id"]
            for i in range(3)]
    theirs = client.post(f"/api/chats/{chat['id']}/messages", json={"text": "hi"}, headers=b["headers"]).json()["id"]
    r = client.post(f"/api/chats/{chat['id']}/messages/delete", json={"ids": [*mine, theirs]}, headers=a["headers"])
    assert r.status_code == 200 and r.json()["deleted"] == mine  # bob's message is skipped
    assert client.post(f"/api/chats/{chat['id']}/messages/delete", json={"ids": [theirs]}, headers=a["headers"]).status_code == 403
    left = [m for m in client.get(f"/api/chats/{chat['id']}/messages", headers=a["headers"]).json()["items"] if not m["deleted"]]
    assert [m["id"] for m in left] == [theirs]
    # ids from another chat are ignored
    other = client.post("/api/chats/saved", headers=a["headers"]).json()
    note = client.post(f"/api/chats/{other['id']}/messages", json={"text": "x"}, headers=a["headers"]).json()["id"]
    assert client.post(f"/api/chats/{chat['id']}/messages/delete", json={"ids": [note]}, headers=a["headers"]).status_code == 403
