def test_birthday_and_name_color(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    r = client.patch("/api/users/me", json={"birthday": "1999-05-17", "name_color": 3}, headers=a["headers"])
    assert r.status_code == 200, r.text
    assert r.json()["birthday"] == "1999-05-17" and r.json()["name_color"] == 3
    other = client.get(f"/api/users/{a['id']}", headers=b["headers"]).json()
    assert other["birthday"] == "1999-05-17" and other["name_color"] == 3
    # untouched when not sent, cleared with null
    assert client.patch("/api/users/me", json={"bio": "hi"}, headers=a["headers"]).json()["name_color"] == 3
    r = client.patch("/api/users/me", json={"birthday": None, "name_color": None}, headers=a["headers"]).json()
    assert r["birthday"] is None and r["name_color"] is None
    assert client.patch("/api/users/me", json={"birthday": "2999-01-01"}, headers=a["headers"]).status_code == 422
    assert client.patch("/api/users/me", json={"name_color": 9}, headers=a["headers"]).status_code == 422
    # sender colour travels with messages
    client.patch("/api/users/me", json={"name_color": 5}, headers=a["headers"])
    cid = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    msg = client.post(f"/api/chats/{cid}/messages", json={"text": "x"}, headers=a["headers"]).json()
    assert msg["sender"]["name_color"] == 5


def test_folder_extras(client, make_user):
    a, b, c = make_user("alice"), make_user("bob"), make_user("carl")
    ab = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    r = client.post(
        "/api/folders",
        json={"name": "Work", "emoji": "💼", "color": 2, "include_private": True, "include_channels": True, "excluded_chat_ids": [ab]},
        headers=a["headers"],
    )
    assert r.status_code == 201, r.text
    f = r.json()
    assert f["emoji"] == "💼" and f["color"] == 2 and f["include_channels"] and f["excluded_chat_ids"] == [ab]
    assert f["chat_ids"] == []
    # a chat can't be both included and excluded: inclusion wins
    r = client.put(f"/api/folders/{f['id']}", json={"name": "Work", "chat_ids": [ab], "excluded_chat_ids": [ab]}, headers=a["headers"])
    assert r.json()["chat_ids"] == [ab] and r.json()["excluded_chat_ids"] == []
    assert client.post("/api/folders", json={"name": "X", "color": 7, "include_private": True}, headers=a["headers"]).status_code == 422
