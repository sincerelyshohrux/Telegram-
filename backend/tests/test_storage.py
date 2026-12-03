import io


def test_media_index(client, make_user):
    a, b, c = make_user("alice"), make_user("bob"), make_user("carl")
    cid = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    r = client.post(f"/api/chats/{cid}/files", files={"file": ("notes.txt", io.BytesIO(b"hello world"), "text/plain")}, headers=a["headers"])
    assert r.status_code == 201
    mid = r.json()["id"]
    client.post(f"/api/chats/{cid}/messages", json={"text": "no file"}, headers=a["headers"])
    # forwarding into Saved Messages shares the file: listed once
    saved = client.post("/api/chats/saved", headers=b["headers"]).json()["id"]
    client.post("/api/messages/forward", json={"message_ids": [mid], "chat_id": saved}, headers=b["headers"])
    items = client.get("/api/storage/media", headers=b["headers"]).json()
    assert len(items) == 1 and items[0]["kind"] == "file" and items[0]["size"] == 11 and items[0]["name"] == "notes.txt"
    assert client.get("/api/storage/media", headers=c["headers"]).json() == []
