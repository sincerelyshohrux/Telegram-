from datetime import datetime, timedelta, timezone


def test_mute_and_silent(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    cid = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    r = client.post(f"/api/chats/{cid}/mute", json={"seconds": 3600}, headers=b["headers"]).json()
    assert r["muted_until"] is not None
    assert client.post(f"/api/chats/{cid}/mute", json={"seconds": 0}, headers=b["headers"]).json()["muted_until"].startswith("2100")
    # muted + archived chats stay archived on new messages
    client.post(f"/api/chats/{cid}/archive", json={"archived": True}, headers=b["headers"])
    msg = client.post(f"/api/chats/{cid}/messages", json={"text": "psst", "silent": True}, headers=a["headers"]).json()
    assert msg["silent"] is True
    assert client.get(f"/api/chats/{cid}", headers=b["headers"]).json()["archived"] is True
    assert client.post(f"/api/chats/{cid}/mute", json={"seconds": None}, headers=b["headers"]).json()["muted_until"] is None


def test_block(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    cid = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    assert client.post(f"/api/users/{b['id']}/block", headers=a["headers"]).status_code == 204
    assert client.get(f"/api/chats/{cid}", headers=a["headers"]).json()["blocked"] is True
    assert [u["id"] for u in client.get("/api/blocked", headers=a["headers"]).json()] == [b["id"]]
    r = client.post(f"/api/chats/{cid}/messages", json={"text": "hi"}, headers=b["headers"])
    assert r.status_code == 403 and "can't" in r.json()["detail"]
    assert client.post(f"/api/chats/{cid}/messages", json={"text": "hi"}, headers=a["headers"]).status_code == 403
    assert client.delete(f"/api/users/{b['id']}/block", headers=a["headers"]).status_code == 204
    assert client.post(f"/api/chats/{cid}/messages", json={"text": "hi"}, headers=b["headers"]).status_code == 201
    assert client.post(f"/api/users/{a['id']}/block", headers=a["headers"]).status_code == 400


def test_invite_links(client, make_user):
    a, b, c = make_user("alice"), make_user("bob"), make_user("carl")
    gid = client.post("/api/chats/group", json={"title": "G", "member_ids": [b["id"]]}, headers=a["headers"]).json()["id"]
    assert client.post(f"/api/chats/{gid}/invites", headers=b["headers"]).status_code == 403
    inv = client.post(f"/api/chats/{gid}/invites", headers=a["headers"]).json()
    prev = client.get(f"/api/invites/{inv['token']}", headers=c["headers"]).json()
    assert prev["title"] == "G" and prev["joined"] is False and prev["members_count"] == 2
    joined = client.post(f"/api/invites/{inv['token']}/join", headers=c["headers"])
    assert joined.status_code == 200 and len(joined.json()["members"]) == 3
    assert client.get(f"/api/chats/{gid}/invites", headers=a["headers"]).json()[0]["uses"] == 1
    assert client.delete(f"/api/chats/{gid}/invites/{inv['token']}", headers=a["headers"]).status_code == 204
    assert client.get(f"/api/invites/{inv['token']}", headers=make_user("dan")["headers"]).status_code == 404


def test_scheduled_messages(client, make_user):
    import asyncio

    from app.database import SessionLocal
    from app.models import ScheduledMessage
    from app.routers.extras import deliver_due
    from sqlalchemy import update

    a, b = make_user("alice"), make_user("bob")
    cid = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    soon = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    assert client.post(f"/api/chats/{cid}/scheduled", json={"text": "x", "send_at": "2001-01-01T00:00:00Z"}, headers=a["headers"]).status_code == 400
    s = client.post(f"/api/chats/{cid}/scheduled", json={"text": "later", "send_at": soon}, headers=a["headers"])
    assert s.status_code == 201, s.text
    assert len(client.get(f"/api/chats/{cid}/scheduled", headers=a["headers"]).json()) == 1
    assert client.get(f"/api/chats/{cid}/scheduled", headers=b["headers"]).json() == []  # only the sender sees them
    assert client.get(f"/api/chats/{cid}/messages", headers=b["headers"]).json()["items"] == []

    async def make_due():
        async with SessionLocal() as db:
            await db.execute(update(ScheduledMessage).values(send_at=datetime.now(timezone.utc) - timedelta(seconds=1)))
            await db.commit()
            return await deliver_due(db)

    assert asyncio.run(make_due()) == 1
    assert [m["text"] for m in client.get(f"/api/chats/{cid}/messages", headers=b["headers"]).json()["items"]] == ["later"]
    s2 = client.post(f"/api/chats/{cid}/scheduled", json={"text": "now!", "send_at": soon}, headers=a["headers"]).json()
    assert client.post(f"/api/scheduled/{s2['id']}/send", headers=b["headers"]).status_code == 404
    assert client.post(f"/api/scheduled/{s2['id']}/send", headers=a["headers"]).status_code == 204
    assert client.get(f"/api/chats/{cid}/messages", headers=b["headers"]).json()["items"][-1]["text"] == "now!"
