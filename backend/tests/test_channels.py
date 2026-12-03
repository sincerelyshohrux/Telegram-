def test_channel_flow(client, make_user):
    owner, sub, reader = make_user("olga"), make_user("sam"), make_user("rita")
    r = client.post(
        "/api/chats/channel",
        json={"title": " News ", "description": "Daily news", "username": "News_Daily", "member_ids": [sub["id"]]},
        headers=owner["headers"],
    )
    assert r.status_code == 201, r.text
    ch = r.json()
    assert ch["type"] == "channel" and ch["title"] == "News" and ch["username"] == "news_daily"
    assert ch["my_role"] == "admin" and ch["members_count"] == 2
    cid = ch["id"]

    # the link is taken for users and other channels
    assert client.get("/api/users/check-username", params={"username": "news_daily"}, headers=reader["headers"]).json()["available"] is False
    assert client.post("/api/chats/channel", json={"title": "X", "username": "news_daily"}, headers=reader["headers"]).status_code == 409

    # only admins post
    assert client.post(f"/api/chats/{cid}/messages", json={"text": "hi"}, headers=sub["headers"]).status_code == 403
    post = client.post(f"/api/chats/{cid}/messages", json={"text": "Breaking"}, headers=owner["headers"])
    assert post.status_code == 201 and post.json()["views"] == 1

    # subscribers don't see the subscriber list
    sub_view = client.get(f"/api/chats/{cid}", headers=sub["headers"]).json()
    assert {m["user"]["id"] for m in sub_view["members"]} == {owner["id"], sub["id"]} and sub_view["my_role"] == "member"

    # public preview, search and join
    prev = client.get("/api/chats/public/@News_Daily", headers=reader["headers"]).json()
    assert prev["joined"] is False and prev["members_count"] == 2 and prev["description"] == "Daily news"
    found = client.get("/api/chats/public/search", params={"q": "news"}, headers=reader["headers"]).json()
    assert [c["id"] for c in found] == [cid]
    joined = client.post(f"/api/chats/{cid}/join", headers=reader["headers"])
    assert joined.status_code == 200 and joined.json()["members_count"] == 3
    owner_view = client.get(f"/api/chats/{cid}", headers=owner["headers"]).json()
    assert len(owner_view["members"]) == 3

    # views grow as subscribers read
    mid = post.json()["id"]
    client.post(f"/api/chats/{cid}/read", json={"message_id": mid}, headers=reader["headers"])
    hist = client.get(f"/api/chats/{cid}/messages", headers=owner["headers"]).json()
    assert hist["items"][-1]["views"] == 2

    # edit info; leave
    upd = client.patch(f"/api/chats/{cid}", json={"description": "New", "username": ""}, headers=owner["headers"]).json()
    assert upd["description"] == "New" and upd["username"] is None
    assert client.post(f"/api/chats/{cid}/join", headers=make_user("tom")["headers"]).status_code == 404  # private now
    assert client.post(f"/api/chats/{cid}/leave", headers=reader["headers"]).status_code == 204
    assert client.get(f"/api/chats/{cid}", headers=reader["headers"]).status_code == 403
