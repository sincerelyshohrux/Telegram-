def test_forum_topics(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    gid = client.post("/api/chats/group", json={"title": "Dev", "member_ids": [b["id"]]}, headers=a["headers"]).json()["id"]
    assert client.get(f"/api/chats/{gid}/topics", headers=a["headers"]).status_code == 400
    assert client.patch(f"/api/chats/{gid}", json={"forum": True}, headers=b["headers"]).status_code == 403
    assert client.patch(f"/api/chats/{gid}", json={"forum": True}, headers=a["headers"]).json()["forum"] is True

    t = client.post(f"/api/chats/{gid}/topics", json={"title": " Backend ", "icon": "🐍"}, headers=b["headers"]).json()
    assert t["title"] == "Backend"
    client.post(f"/api/chats/{gid}/messages", json={"text": "general hi"}, headers=a["headers"])
    m = client.post(f"/api/chats/{gid}/messages", json={"text": "api question", "topic_id": t["id"]}, headers=a["headers"]).json()
    assert m["topic_id"] == t["id"]
    hist = lambda q: [x["text"] for x in client.get(f"/api/chats/{gid}/messages", params=q, headers=b["headers"]).json()["items"]]
    assert hist({"topic_id": t["id"]}) == ["api question"]
    assert hist({"topic_id": 0}) == ["general hi"]
    assert len(hist({})) == 2
    assert client.get(f"/api/chats/{gid}/topics", headers=b["headers"]).json()[0]["messages_count"] == 1

    # closed topics: only admins write
    assert client.patch(f"/api/topics/{t['id']}", json={"closed": True}, headers=b["headers"]).json()["closed"] is True  # creator
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "x", "topic_id": t["id"]}, headers=b["headers"]).status_code == 403
    assert client.post(f"/api/chats/{gid}/messages", json={"text": "admin", "topic_id": t["id"]}, headers=a["headers"]).status_code == 201
    # topic from another chat is rejected
    other = client.post("/api/chats/group", json={"title": "X", "member_ids": []}, headers=a["headers"]).json()["id"]
    assert client.post(f"/api/chats/{other}/messages", json={"text": "x", "topic_id": t["id"]}, headers=a["headers"]).status_code == 400
    assert client.delete(f"/api/topics/{t['id']}", headers=a["headers"]).status_code == 204
    assert hist({}) == ["general hi"]


def test_channel_comments(client, make_user):
    owner, sub = make_user("olga"), make_user("sam")
    cid = client.post("/api/chats/channel", json={"title": "News", "member_ids": [sub["id"]]}, headers=owner["headers"]).json()["id"]
    post = client.post(f"/api/chats/{cid}/messages", json={"text": "Big news"}, headers=owner["headers"]).json()
    assert post["comments_count"] == 0
    # subscribers can comment but not post
    assert client.post(f"/api/chats/{cid}/messages", json={"text": "nope"}, headers=sub["headers"]).status_code == 403
    c = client.post(f"/api/chats/{cid}/messages", json={"text": "wow", "thread_root_id": post["id"]}, headers=sub["headers"])
    assert c.status_code == 201 and c.json()["thread_root_id"] == post["id"]
    assert client.post(f"/api/chats/{cid}/messages", json={"text": "x", "thread_root_id": c.json()["id"]}, headers=sub["headers"]).status_code == 400
    main = client.get(f"/api/chats/{cid}/messages", headers=sub["headers"]).json()["items"]
    assert [m["text"] for m in main] == ["Big news"] and main[0]["comments_count"] == 1
    thread = client.get(f"/api/chats/{cid}/messages", params={"thread_root_id": post["id"]}, headers=owner["headers"]).json()["items"]
    assert [m["text"] for m in thread] == ["wow"]
    # comments don't become the chat's last message or unread
    ch = client.get(f"/api/chats/{cid}", headers=owner["headers"]).json()
    assert ch["last_message"]["text"] == "Big news" and ch["unread_count"] == 0
    # admins can turn comments off
    assert client.patch(f"/api/chats/{cid}", json={"comments": False}, headers=owner["headers"]).json()["comments"] is False
    assert client.post(f"/api/chats/{cid}/messages", json={"text": "late", "thread_root_id": post["id"]}, headers=sub["headers"]).status_code == 403
