PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def setup_chat(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat_id = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    return a, b, chat_id


def send(client, user, chat_id, text):
    r = client.post(f"/api/chats/{chat_id}/messages", json={"text": text}, headers=user["headers"])
    assert r.status_code == 201
    return r.json()


def test_reactions(client, make_user):
    a, b, chat_id = setup_chat(client, make_user)
    m = send(client, a, chat_id, "hi")
    r = client.put(f"/api/messages/{m['id']}/reaction", json={"emoji": "👍"}, headers=b["headers"]).json()
    assert r["reactions"] == [{"emoji": "👍", "count": 1, "user_ids": [b["id"]]}]
    client.put(f"/api/messages/{m['id']}/reaction", json={"emoji": "👍"}, headers=a["headers"])
    r = client.put(f"/api/messages/{m['id']}/reaction", json={"emoji": "❤️"}, headers=b["headers"]).json()
    assert {x["emoji"]: x["count"] for x in r["reactions"]} == {"👍": 1, "❤️": 1}
    # same emoji again removes it
    r = client.put(f"/api/messages/{m['id']}/reaction", json={"emoji": "❤️"}, headers=b["headers"]).json()
    assert r["reactions"] == [{"emoji": "👍", "count": 1, "user_ids": [a["id"]]}]
    items = client.get(f"/api/chats/{chat_id}/messages", headers=b["headers"]).json()["items"]
    assert items[0]["reactions"][0]["emoji"] == "👍"
    c = make_user("eve")
    assert client.put(f"/api/messages/{m['id']}/reaction", json={"emoji": "👍"}, headers=c["headers"]).status_code == 403


def test_forward_and_shared_files(client, make_user):
    a, b, chat_id = setup_chat(client, make_user)
    c = make_user("carl")
    other = client.post("/api/chats/private", json={"user_id": c["id"]}, headers=a["headers"]).json()["id"]
    text = send(client, b, chat_id, "forward me")
    img = client.post(f"/api/chats/{chat_id}/files", files={"file": ("p.png", PNG, "image/png")}, headers=b["headers"]).json()

    r = client.post("/api/messages/forward", json={"message_ids": [img["id"], text["id"]], "to_chat_id": other}, headers=a["headers"])
    assert r.status_code == 201
    copies = r.json()
    assert [m["text"] for m in copies] == ["forward me", ""]  # original order (by id)
    assert copies[0]["forward_from_name"] == "Bob" and copies[0]["forward_from_user_id"] == b["id"]
    assert copies[1]["file_url"] == img["file_url"]
    # forwarding a forward keeps the original author
    again = client.post("/api/messages/forward", json={"message_ids": [copies[0]["id"]], "to_chat_id": other}, headers=c["headers"]).json()
    assert again[0]["forward_from_name"] == "Bob"
    # deleting the original keeps the file for the copy
    client.delete(f"/api/messages/{img['id']}", headers=b["headers"])
    assert client.get(img["file_url"]).status_code == 200
    # can't forward from a chat you're not in, or into one
    assert client.post("/api/messages/forward", json={"message_ids": [text["id"]], "to_chat_id": other}, headers=c["headers"]).status_code == 403
    assert client.post("/api/messages/forward", json={"message_ids": [text["id"]], "to_chat_id": chat_id}, headers=c["headers"]).status_code == 403


def test_pin(client, make_user):
    a, b, chat_id = setup_chat(client, make_user)
    m = send(client, a, chat_id, "important")
    assert client.post(f"/api/chats/{chat_id}/pin", json={"message_id": m["id"]}, headers=b["headers"]).status_code == 204
    chat = client.get(f"/api/chats/{chat_id}", headers=a["headers"]).json()
    assert chat["pinned_message"]["id"] == m["id"] and chat["pinned_message"]["text"] == "important"
    client.post(f"/api/chats/{chat_id}/pin", json={"message_id": None}, headers=a["headers"])
    assert client.get(f"/api/chats/{chat_id}", headers=a["headers"]).json()["pinned_message"] is None

    group = client.post("/api/chats/group", json={"title": "G", "member_ids": [b["id"]]}, headers=a["headers"]).json()["id"]
    gm = send(client, b, group, "x")
    assert client.post(f"/api/chats/{group}/pin", json={"message_id": gm["id"]}, headers=b["headers"]).status_code == 403
    assert client.post(f"/api/chats/{group}/pin", json={"message_id": gm["id"]}, headers=a["headers"]).status_code == 204
    # deleted pinned messages disappear from the pin
    client.delete(f"/api/messages/{gm['id']}", headers=b["headers"])
    assert client.get(f"/api/chats/{group}", headers=a["headers"]).json()["pinned_message"] is None


def test_voice_video_audio_files(client, make_user):
    a, b, chat_id = setup_chat(client, make_user)
    voice = client.post(
        f"/api/chats/{chat_id}/files",
        files={"file": ("voice.webm", b"\x1a\x45\xdf\xa3 fake opus", "audio/webm")},
        data={"voice": "true", "duration": "7"},
        headers=a["headers"],
    ).json()
    assert voice["file_type"] == "voice" and voice["duration"] == 7
    video = client.post(f"/api/chats/{chat_id}/files", files={"file": ("clip.mp4", b"\x00\x00\x00 ftypmp4", "video/mp4")}, headers=a["headers"]).json()
    assert video["file_type"] == "video"
    song = client.post(f"/api/chats/{chat_id}/files", files={"file": ("song.mp3", b"ID3 fake", "audio/mpeg")}, headers=a["headers"]).json()
    assert song["file_type"] == "audio"
    exe = client.post(f"/api/chats/{chat_id}/files", files={"file": ("x.mp4", b"MZ", "application/octet-stream")}, headers=a["headers"]).json()
    assert exe["file_type"] == "file"


def test_saved_messages(client, make_user):
    a = make_user("alice")
    r = client.post("/api/chats/saved", headers=a["headers"]).json()
    assert r["is_saved"] and r["title"] == "Saved Messages" and len(r["members"]) == 1
    assert client.post("/api/chats/saved", headers=a["headers"]).json()["id"] == r["id"]
    send(client, a, r["id"], "note to self")
    chats = client.get("/api/chats", headers=a["headers"]).json()
    assert chats[0]["is_saved"] and chats[0]["unread_count"] == 0


def test_video_note(client, make_user):
    import io

    a, b = make_user("alice"), make_user("bob")
    cid = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    r = client.post(
        f"/api/chats/{cid}/files",
        files={"file": ("note.webm", io.BytesIO(b"\x1aE\xdf\xa3fake"), "video/webm")},
        data={"video_note": "true", "duration": "12"},
        headers=a["headers"],
    )
    assert r.status_code == 201, r.text
    assert r.json()["file_type"] == "video_note" and r.json()["duration"] == 12
    bad = client.post(
        f"/api/chats/{cid}/files",
        files={"file": ("a.txt", io.BytesIO(b"hi"), "text/plain")},
        data={"video_note": "true"},
        headers=a["headers"],
    )
    assert bad.status_code == 400
