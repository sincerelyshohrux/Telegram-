def _channel(client, owner, members, **kw):
    r = client.post("/api/chats/channel", json={"title": "News", "member_ids": [m["id"] for m in members], **kw},
                    headers=owner["headers"])
    assert r.status_code == 201, r.text
    return r.json()


def _chat(client, user, cid):
    return client.get(f"/api/chats/{cid}", headers=user["headers"]).json()


def _post(client, user, cid, text):
    return client.post(f"/api/chats/{cid}/messages", json={"text": text}, headers=user["headers"])


def test_admin_rights(client, make_user):
    owner, ed, sub = make_user("olga"), make_user("eddie"), make_user("sam")
    ch = _channel(client, owner, [ed, sub])
    cid = ch["id"]
    assert ch["is_owner"] and "add_admins" in ch["my_rights"] and "post_messages" in ch["my_rights"]

    # promote Eddie: can post, but not delete others' posts or add admins
    r = client.patch(f"/api/chats/{cid}/members/{ed['id']}",
                     json={"role": "admin", "rights": ["post_messages", "pin_messages"], "title": "Editor"},
                     headers=owner["headers"])
    assert r.status_code == 200, r.text
    eddie = next(m for m in r.json()["members"] if m["user"]["id"] == ed["id"])
    assert eddie["rights"] == ["post_messages", "pin_messages"] and eddie["title"] == "Editor"
    assert _chat(client, ed, cid)["my_rights"] == ["post_messages", "pin_messages"]

    post = _post(client, owner, cid, "owner's post").json()
    assert _post(client, ed, cid, "eddie's post").status_code == 201
    assert client.delete(f"/api/messages/{post['id']}", headers=ed["headers"]).status_code == 403
    assert client.patch(f"/api/messages/{post['id']}", json={"text": "x"}, headers=ed["headers"]).status_code == 403
    # can't promote anyone or touch the owner
    assert client.patch(f"/api/chats/{cid}/members/{sub['id']}", json={"role": "admin"}, headers=ed["headers"]).status_code == 403
    assert client.delete(f"/api/chats/{cid}/members/{sub['id']}", headers=ed["headers"]).status_code == 403
    assert client.patch(f"/api/chats/{cid}", json={"title": "Hacked"}, headers=ed["headers"]).status_code == 403

    # with more rights Eddie can delete and edit others' posts
    client.patch(f"/api/chats/{cid}/members/{ed['id']}",
                 json={"role": "admin", "rights": ["post_messages", "edit_messages", "delete_messages", "add_admins"]},
                 headers=owner["headers"])
    assert client.patch(f"/api/messages/{post['id']}", json={"text": "fixed typo"}, headers=ed["headers"]).status_code == 200
    assert client.delete(f"/api/messages/{post['id']}", headers=ed["headers"]).status_code == 204
    # ...but can't hand out rights he doesn't have, or demote the owner
    r = client.patch(f"/api/chats/{cid}/members/{sub['id']}", json={"role": "admin", "rights": ["ban_users"]}, headers=ed["headers"])
    assert r.status_code == 403
    assert client.patch(f"/api/chats/{cid}/members/{owner['id']}", json={"role": "member"}, headers=ed["headers"]).status_code == 403
    assert client.delete(f"/api/chats/{cid}/members/{owner['id']}", headers=ed["headers"]).status_code == 403
    # without post rights an admin can't post
    client.patch(f"/api/chats/{cid}/members/{ed['id']}", json={"role": "admin", "rights": ["pin_messages"]}, headers=owner["headers"])
    assert _post(client, ed, cid, "nope").status_code == 403
    # subscribers still can't
    assert _post(client, sub, cid, "nope").status_code == 403


def test_group_admins_delete_others_messages(client, make_user):
    a, b, c = make_user("ann"), make_user("bob"), make_user("cat")
    g = client.post("/api/chats/group", json={"title": "G", "member_ids": [b["id"], c["id"]]}, headers=a["headers"]).json()
    msg = _post(client, c, g["id"], "spam").json()
    assert client.delete(f"/api/messages/{msg['id']}", headers=b["headers"]).status_code == 403  # plain member
    assert client.delete(f"/api/messages/{msg['id']}", headers=a["headers"]).status_code == 204  # owner
    assert "edit_messages" not in _chat(client, a, g["id"])["my_rights"]  # channel-only right


def test_removed_users(client, make_user):
    owner, sub = make_user("olga"), make_user("sam")
    ch = _channel(client, owner, [sub], username="removal_test")
    cid = ch["id"]
    inv = client.post(f"/api/chats/{cid}/invites", headers=owner["headers"]).json()
    assert client.delete(f"/api/chats/{cid}/members/{sub['id']}", headers=owner["headers"]).status_code == 200
    banned = client.get(f"/api/chats/{cid}/banned", headers=owner["headers"]).json()
    assert [u["id"] for u in banned] == [sub["id"]]
    assert client.post(f"/api/chats/{cid}/join", headers=sub["headers"]).status_code == 403
    assert client.post(f"/api/invites/{inv['token']}/join", headers=sub["headers"]).status_code == 403
    # unban -> can join again
    assert client.delete(f"/api/chats/{cid}/banned/{sub['id']}", headers=owner["headers"]).status_code == 204
    assert client.post(f"/api/chats/{cid}/join", headers=sub["headers"]).status_code == 200
    # removing again and then adding back also lifts the ban
    client.delete(f"/api/chats/{cid}/members/{sub['id']}", headers=owner["headers"])
    client.post(f"/api/chats/{cid}/members", json={"user_ids": [sub["id"]]}, headers=owner["headers"])
    assert client.get(f"/api/chats/{cid}/banned", headers=owner["headers"]).json() == []
    assert client.get(f"/api/chats/{cid}/banned", headers=sub["headers"]).status_code == 403


def test_channel_settings_reactions_discussion_report(client, make_user):
    owner, sub = make_user("olga"), make_user("sam")
    ch = _channel(client, owner, [sub])
    cid = ch["id"]
    assert ch["allowed_reactions"] is None and ch["signatures"] is False
    r = client.patch(f"/api/chats/{cid}", json={"signatures": True, "reactions_mode": "some", "reactions": ["👍", "🔥", "👍"],
                                               "color": 3}, headers=owner["headers"]).json()
    assert r["signatures"] and r["allowed_reactions"] == ["👍", "🔥"] and r["color"] == 3
    post = _post(client, owner, cid, "hello").json()
    assert client.put(f"/api/messages/{post['id']}/reaction", json={"emoji": "❤️"}, headers=sub["headers"]).status_code == 400
    assert client.put(f"/api/messages/{post['id']}/reaction", json={"emoji": "🔥"}, headers=sub["headers"]).status_code == 200
    r = client.patch(f"/api/chats/{cid}", json={"reactions_mode": "none"}, headers=owner["headers"]).json()
    assert r["allowed_reactions"] == []
    assert client.put(f"/api/messages/{post['id']}/reaction", json={"emoji": "👍"}, headers=sub["headers"]).status_code == 400

    # discussion group: must be a group you administer
    g = client.post("/api/chats/group", json={"title": "News chat", "member_ids": [sub["id"]]}, headers=owner["headers"]).json()
    other = client.post("/api/chats/group", json={"title": "Sam's", "member_ids": [owner["id"]]}, headers=sub["headers"]).json()
    assert client.patch(f"/api/chats/{cid}", json={"discussion_chat_id": other["id"]}, headers=owner["headers"]).status_code == 400
    r = client.patch(f"/api/chats/{cid}", json={"discussion_chat_id": g["id"]}, headers=owner["headers"]).json()
    assert r["discussion_chat_id"] == g["id"] and r["discussion_title"] == "News chat"
    assert _chat(client, sub, cid)["discussion_title"] == "News chat"
    r = client.patch(f"/api/chats/{cid}", json={"discussion_chat_id": 0}, headers=owner["headers"]).json()
    assert r["discussion_chat_id"] is None

    # reports
    assert client.post(f"/api/chats/{cid}/report", json={"reason": "spam", "message_ids": [post["id"], 999999]},
                       headers=sub["headers"]).status_code == 204
    assert client.post(f"/api/chats/{cid}/report", json={"reason": "nonsense"}, headers=sub["headers"]).status_code == 422
    stranger = make_user("zed")
    assert client.post(f"/api/chats/{cid}/report", json={"reason": "spam"}, headers=stranger["headers"]).status_code == 404
