import io
from datetime import timedelta

PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"
    b"\x00\x00\x00\rIDATx\x9cc\xf8\x0f\x00\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82"
)


def post_story(client, user, data=PNG, name="s.png", ctype="image/png", caption="hi"):
    return client.post(
        "/api/stories",
        files={"file": (name, io.BytesIO(data), ctype)},
        data={"caption": caption},
        headers=user["headers"],
    )


def test_story_lifecycle(client, make_user):
    a, b, stranger = make_user("alice"), make_user("bob"), make_user("eve")
    client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"])

    with client.websocket_connect(f"/ws?token={b['access']}") as ws:
        ws.receive_json()
        r = post_story(client, a)
        assert r.status_code == 201, r.text
        story = r.json()
        assert story["kind"] == "image" and story["caption"] == "hi" and story["views_count"] == 0
        ev = ws.receive_json()
        while ev["type"] != "story_new":
            ev = ws.receive_json()
        assert ev["data"]["user_id"] == a["id"]

    feed_b = client.get("/api/stories", headers=b["headers"]).json()
    assert len(feed_b) == 1 and feed_b[0]["user"]["id"] == a["id"] and feed_b[0]["has_unseen"]
    # strangers don't see it and can't open it
    assert client.get("/api/stories", headers=stranger["headers"]).json() == []
    assert client.post(f"/api/stories/{story['id']}/view", headers=stranger["headers"]).status_code == 404

    assert client.post(f"/api/stories/{story['id']}/view", headers=b["headers"]).status_code == 204
    assert client.post(f"/api/stories/{story['id']}/view", headers=b["headers"]).status_code == 204  # idempotent
    assert client.put(f"/api/stories/{story['id']}/reaction", json={"emoji": "🔥"}, headers=b["headers"]).status_code == 204
    feed_b = client.get("/api/stories", headers=b["headers"]).json()
    assert not feed_b[0]["has_unseen"] and feed_b[0]["stories"][0]["my_reaction"] == "🔥"

    own = client.get("/api/stories", headers=a["headers"]).json()
    assert own[0]["user"]["id"] == a["id"] and own[0]["stories"][0]["views_count"] == 1
    viewers = client.get(f"/api/stories/{story['id']}/views", headers=a["headers"]).json()
    assert viewers[0]["user"]["id"] == b["id"] and viewers[0]["reaction"] == "🔥"
    assert client.get(f"/api/stories/{story['id']}/views", headers=b["headers"]).status_code == 403

    assert client.delete(f"/api/stories/{story['id']}", headers=b["headers"]).status_code == 404
    assert client.delete(f"/api/stories/{story['id']}", headers=a["headers"]).status_code == 204
    assert client.get("/api/stories", headers=b["headers"]).json() == []


def test_story_validation_and_expiry(client, make_user):
    import asyncio

    from app.database import SessionLocal, utcnow
    from app.models import Story
    from app.routers.stories import purge_expired
    from sqlalchemy import update

    a = make_user("alice")
    r = post_story(client, a, data=b"%PDF-1.4 hello", name="doc.pdf", ctype="application/pdf")
    assert r.status_code == 400
    sid = post_story(client, a).json()["id"]

    async def expire():
        async with SessionLocal() as db:
            await db.execute(update(Story).values(expires_at=utcnow() - timedelta(minutes=1)))
            await db.commit()
            return await purge_expired(db)

    assert asyncio.run(expire()) == 1
    assert client.get("/api/stories", headers=a["headers"]).json() == []
    assert client.post(f"/api/stories/{sid}/view", headers=a["headers"]).status_code == 404
