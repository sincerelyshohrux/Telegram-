from tests.conftest import login_with_phone


def headers_for(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_sessions_list_and_terminate(client, make_user):
    u = make_user("alice")
    second = login_with_phone(client, u["phone"])["auth"]
    h2 = headers_for(second["access_token"])

    sessions = client.get("/api/sessions", headers=u["headers"]).json()
    assert len(sessions) == 2
    assert sessions[0]["is_current"] is True
    other = next(s for s in sessions if not s["is_current"])

    # can't terminate yourself here; terminating the other one logs it out at once
    me = sessions[0]["id"]
    assert client.delete(f"/api/sessions/{me}", headers=u["headers"]).status_code == 400
    assert client.delete(f"/api/sessions/{other['id']}", headers=u["headers"]).status_code == 204
    assert client.get("/api/auth/me", headers=h2).status_code == 401
    assert client.post("/api/auth/refresh", json={"refresh_token": second["refresh_token"]}).status_code == 401
    assert client.get("/api/auth/me", headers=u["headers"]).status_code == 200


def test_session_survives_token_rotation(client, make_user):
    u = make_user("bob")
    before = client.get("/api/sessions", headers=u["headers"]).json()
    r = client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]}).json()
    after = client.get("/api/sessions", headers=headers_for(r["access_token"])).json()
    assert [s["id"] for s in before] == [s["id"] for s in after]
    # the old access token still belongs to the (still active) session
    assert client.get("/api/auth/me", headers=u["headers"]).status_code == 200


def test_terminate_all_other_sessions(client, make_user):
    u = make_user("carl")
    others = [login_with_phone(client, u["phone"])["auth"] for _ in range(2)]
    assert client.delete("/api/sessions", headers=u["headers"]).status_code == 204
    assert len(client.get("/api/sessions", headers=u["headers"]).json()) == 1
    for o in others:
        assert client.get("/api/auth/me", headers=headers_for(o["access_token"])).status_code == 401


def test_terminated_session_websocket_is_closed(client, make_user):
    u = make_user("dina")
    second = login_with_phone(client, u["phone"])["auth"]
    with client.websocket_connect(f"/ws?token={second['access_token']}") as ws:
        assert ws.receive_json()["type"] == "connected"
        ws.receive_json()  # presence
        sid = next(s["id"] for s in client.get("/api/sessions", headers=u["headers"]).json() if not s["is_current"])
        client.delete(f"/api/sessions/{sid}", headers=u["headers"])
        assert ws.receive_json()["type"] == "session_terminated"


def test_privacy_hides_last_seen_and_shares_phone(client, make_user):
    a, b = make_user("erin"), make_user("finn")
    client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"])
    me = client.get("/api/auth/me", headers=a["headers"]).json()
    assert me["privacy"] == {"last_seen": "everybody", "phone": "nobody"}

    # erin goes online, then closes the app -> bob sees last seen
    with client.websocket_connect(f"/ws?token={a['access']}"):
        pass
    seen = client.get(f"/api/users/{a['id']}", headers=b["headers"]).json()
    assert seen["phone"] is None

    r = client.put("/api/users/me/privacy", json={"last_seen": "nobody", "phone": "everybody"}, headers=a["headers"])
    assert r.status_code == 200 and r.json()["privacy"]["last_seen"] == "nobody"
    seen = client.get(f"/api/users/{a['id']}", headers=b["headers"]).json()
    assert seen["last_seen_at"] is None and seen["is_online"] is False
    assert seen["phone"] == a["phone"]
    # the owner still sees their own data
    assert client.get("/api/auth/me", headers=a["headers"]).json()["phone"] == a["phone"]
    assert client.put("/api/users/me/privacy", json={"phone": "friends"}, headers=a["headers"]).status_code == 422


def test_folders_crud_and_rules(client, make_user):
    a, b, c = make_user("gina"), make_user("hank"), make_user("ivy")
    dm = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    other = client.post("/api/chats/private", json={"user_id": c["id"]}, headers=b["headers"]).json()["id"]

    r = client.post("/api/folders", json={"name": "  Work  ", "chat_ids": [dm, other]}, headers=a["headers"])
    assert r.status_code == 201
    work = r.json()
    assert work["name"] == "Work"
    assert work["chat_ids"] == [dm]  # chats you are not in are dropped

    assert client.post("/api/folders", json={"name": "Empty"}, headers=a["headers"]).status_code == 400
    personal = client.post("/api/folders", json={"name": "Personal", "include_private": True}, headers=a["headers"]).json()

    order = client.put("/api/folders/order", json={"folder_ids": [personal["id"], work["id"]]}, headers=a["headers"])
    assert [f["name"] for f in order.json()] == ["Personal", "Work"]

    upd = client.put(f"/api/folders/{work['id']}", json={"name": "Job", "include_groups": True, "chat_ids": []}, headers=a["headers"])
    assert upd.json()["name"] == "Job" and upd.json()["include_groups"] is True

    # other users can't see or touch it
    assert client.get("/api/folders", headers=b["headers"]).json() == []
    assert client.delete(f"/api/folders/{work['id']}", headers=b["headers"]).status_code == 404
    assert client.delete(f"/api/folders/{work['id']}", headers=a["headers"]).status_code == 204
    assert [f["name"] for f in client.get("/api/folders", headers=a["headers"]).json()] == ["Personal"]
