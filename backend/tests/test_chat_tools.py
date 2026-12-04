import asyncio
from datetime import timedelta

from sqlalchemy import update

from app.database import SessionLocal, utcnow
from app.models import Message
from app.services import message_service


def _pair(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()
    return a, b, chat


def _say(client, user, cid, **body):
    r = client.post(f"/api/chats/{cid}/messages", json=body, headers=user["headers"])
    assert r.status_code == 201, r.text
    return r.json()


def _chat(client, user, cid):
    return client.get(f"/api/chats/{cid}", headers=user["headers"]).json()


def test_drafts(client, make_user):
    a, b, chat = _pair(client, make_user)
    assert client.put(f"/api/chats/{chat['id']}/draft", json={"text": "half a thought"}, headers=a["headers"]).status_code == 204
    assert _chat(client, a, chat["id"])["draft"]["text"] == "half a thought"
    assert _chat(client, b, chat["id"])["draft"] is None  # drafts are private
    with client.websocket_connect(f"/ws?token={a['access']}") as ws:
        ws.receive_json()
        _say(client, a, chat["id"], text="sent!")
        want = {"type": "draft_updated", "data": {"chat_id": chat["id"], "draft": None}}
        assert any(ws.receive_json() == want for _ in range(5))
    assert _chat(client, a, chat["id"])["draft"] is None  # sending clears it
    client.put(f"/api/chats/{chat['id']}/draft", json={"text": "x"}, headers=a["headers"])
    client.put(f"/api/chats/{chat['id']}/draft", json={"text": "   "}, headers=a["headers"])
    assert _chat(client, a, chat["id"])["draft"] is None


def test_auto_delete_timer(client, make_user):
    a, b, chat = _pair(client, make_user)
    assert client.post(f"/api/chats/{chat['id']}/ttl", json={"seconds": 123}, headers=a["headers"]).status_code == 400
    svc = client.post(f"/api/chats/{chat['id']}/ttl", json={"seconds": 86400}, headers=b["headers"])
    assert svc.status_code == 200 and svc.json()["service"] == "ttl:86400"
    assert _chat(client, a, chat["id"])["ttl_seconds"] == 86400
    m = _say(client, a, chat["id"], text="vanishing")
    assert m["expires_at"] is not None
    keep = svc.json()["id"]

    async def expire():
        async with SessionLocal() as db:
            await db.execute(update(Message).where(Message.id == m["id"]).values(expires_at=utcnow() - timedelta(seconds=1)))
            await db.commit()
            return await message_service.delete_expired(db)

    assert asyncio.run(expire()) == 1
    items = client.get(f"/api/chats/{chat['id']}/messages", headers=a["headers"]).json()["items"]
    assert all(x["id"] != m["id"] or x["deleted"] for x in items)  # gone
    assert next(x for x in items if x["id"] == keep)["deleted"] is False  # the service message stays
    client.post(f"/api/chats/{chat['id']}/ttl", json={"seconds": 0}, headers=a["headers"])
    assert _say(client, a, chat["id"], text="stays")["expires_at"] is None
    # groups: only admins who can change info
    c = make_user("cat")
    g = client.post("/api/chats/group", json={"title": "G", "member_ids": [c["id"]]}, headers=a["headers"]).json()
    assert client.post(f"/api/chats/{g['id']}/ttl", json={"seconds": 604800}, headers=c["headers"]).status_code == 403
    assert client.post(f"/api/chats/{g['id']}/ttl", json={"seconds": 604800}, headers=a["headers"]).status_code == 200


def test_location_and_contact(client, make_user):
    a, b, chat = _pair(client, make_user)
    loc = _say(client, a, chat["id"], location={"lat": 41.311081, "lng": 69.240562})
    assert loc["location"] == {"lat": 41.311081, "lng": 69.240562}
    assert client.post(f"/api/chats/{chat['id']}/messages", json={"location": {"lat": 100, "lng": 0}},
                       headers=a["headers"]).status_code == 422
    live = _say(client, a, chat["id"], location={"lat": 41.3, "lng": 69.2, "live_period": 900})
    assert "live_until" in live["location"]
    upd = client.patch(f"/api/messages/{live['id']}/location", json={"lat": 41.31, "lng": 69.25, "heading": 90}, headers=a["headers"])
    assert upd.status_code == 200 and upd.json()["location"]["lng"] == 69.25 and upd.json()["location"]["heading"] == 90
    assert client.patch(f"/api/messages/{live['id']}/location", json={"lat": 1, "lng": 1}, headers=b["headers"]).status_code == 403
    assert client.patch(f"/api/messages/{loc['id']}/location", json={"lat": 1, "lng": 1}, headers=a["headers"]).status_code == 400
    assert client.post(f"/api/messages/{live['id']}/location/stop", headers=a["headers"]).status_code == 200
    assert client.patch(f"/api/messages/{live['id']}/location", json={"lat": 1, "lng": 1}, headers=a["headers"]).status_code == 400

    card = _say(client, a, chat["id"], contact_user_id=b["id"])
    assert card["contact"]["user_id"] == b["id"] and card["contact"]["name"] == "Bob"
    assert "phone" not in card["contact"]  # sharing a contact never leaks a phone number
    assert client.post(f"/api/chats/{chat['id']}/messages", json={"contact_user_id": 999999}, headers=a["headers"]).status_code == 404


def test_gifs(client, make_user, monkeypatch):
    a, b, chat = _pair(client, make_user)
    assert client.get("/api/gifs/search?q=cat", headers=a["headers"]).status_code == 404  # no Tenor key
    gif = client.post(f"/api/chats/{chat['id']}/files", files={"file": ("dance.gif", b"GIF89a" + b"\x00" * 64, "image/gif")},
                      headers=a["headers"]).json()
    text = _say(client, a, chat["id"], text="not a gif")
    assert client.post("/api/gifs/saved", json={"message_id": text["id"]}, headers=b["headers"]).status_code == 400
    saved = client.post("/api/gifs/saved", json={"message_id": gif["id"]}, headers=b["headers"])
    assert saved.status_code == 201
    sid = saved.json()["id"]
    assert [g["id"] for g in client.get("/api/gifs/saved", headers=b["headers"]).json()] == [sid]
    # deleting the original message keeps Bob's saved GIF working
    assert client.delete(f"/api/messages/{gif['id']}", headers=a["headers"]).status_code == 204
    url = client.get("/api/gifs/saved", headers=b["headers"]).json()[0]["url"]
    assert client.get(url).status_code == 200
    sent = client.post(f"/api/chats/{chat['id']}/gif", json={"saved_gif_id": sid}, headers=b["headers"])
    assert sent.status_code == 201 and sent.json()["file_type"] == "gif" and sent.json()["file_url"] == url
    assert client.post(f"/api/chats/{chat['id']}/gif", json={"saved_gif_id": sid}, headers=a["headers"]).status_code == 404
    # only Tenor's media host can be fetched
    r = client.post(f"/api/chats/{chat['id']}/gif", json={"tenor_url": "https://127.0.0.1/x.mp4"}, headers=a["headers"])
    assert r.status_code == 400
    # un-saving keeps the file while a message still uses it
    assert client.delete(f"/api/gifs/saved/{sid}", headers=b["headers"]).status_code == 204
    assert client.get(url).status_code == 200
