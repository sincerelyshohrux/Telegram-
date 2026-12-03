from tests.conftest import login_with_phone, next_phone


def test_phone_signup_flow(client):
    phone = "+998 90 123-45-67"
    r = client.post("/api/auth/send-code", json={"phone": phone})
    assert r.status_code == 200
    body = r.json()
    assert body["phone"] == "+998901234567"
    assert body["is_registered"] is False
    assert len(body["dev_code"]) == body["code_length"] == 5

    r = client.post("/api/auth/sign-in", json={"phone": phone, "code": body["dev_code"]})
    assert r.json()["status"] == "signup_required"
    token = r.json()["signup_token"]

    r = client.post("/api/auth/sign-up", json={"signup_token": token, "first_name": "  Ali  ", "last_name": "Valiyev"})
    assert r.status_code == 201
    user = r.json()["user"]
    assert user["display_name"] == "Ali Valiyev"
    assert user["phone"] == "+998901234567"
    assert user["username"] is None

    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})
    assert me.json()["first_name"] == "Ali"


def test_existing_user_logs_in_with_code(client, make_user):
    u = make_user("alice")
    body = login_with_phone(client, u["phone"])
    assert body["status"] == "ok"
    assert body["auth"]["user"]["id"] == u["id"]


def test_invalid_phone_and_code(client):
    r = client.post("/api/auth/send-code", json={"phone": "12345"})
    assert r.status_code == 422
    assert "phone" in r.json()["detail"].lower()

    phone = next_phone()
    sent = client.post("/api/auth/send-code", json={"phone": phone}).json()
    wrong = "00000" if sent["dev_code"] != "00000" else "11111"
    r = client.post("/api/auth/sign-in", json={"phone": phone, "code": wrong})
    assert r.status_code == 400
    assert r.json()["detail"] == "Invalid code"


def test_code_attempts_limited(client):
    phone = next_phone()
    sent = client.post("/api/auth/send-code", json={"phone": phone}).json()
    wrong = "00000" if sent["dev_code"] != "00000" else "11111"
    for _ in range(5):
        client.post("/api/auth/sign-in", json={"phone": phone, "code": wrong})
    r = client.post("/api/auth/sign-in", json={"phone": phone, "code": sent["dev_code"]})
    assert r.status_code == 429


def test_code_is_single_use_and_resend_is_throttled(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "LOGIN_CODE_RESEND_SECONDS", 60)
    phone = next_phone()
    code = client.post("/api/auth/send-code", json={"phone": phone}).json()["dev_code"]
    assert client.post("/api/auth/send-code", json={"phone": phone}).status_code == 429
    assert client.post("/api/auth/sign-in", json={"phone": phone, "code": code}).status_code == 200
    assert client.post("/api/auth/sign-in", json={"phone": phone, "code": code}).status_code == 400


def test_signup_token_is_required(client):
    r = client.post("/api/auth/sign-up", json={"signup_token": "not-a-real-token", "first_name": "X"})
    assert r.status_code == 401


def test_me_requires_valid_token(client):
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer garbage"}).status_code == 401


def test_refresh_rotates_and_detects_reuse(client, make_user):
    u = make_user("carol")
    r1 = client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]})
    assert r1.status_code == 200
    new_refresh = r1.json()["refresh_token"]
    assert new_refresh != u["refresh"]
    # reusing the rotated token ends this session (both tokens stop working)...
    assert client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]}).status_code == 401
    assert client.post("/api/auth/refresh", json={"refresh_token": new_refresh}).status_code == 401


def test_token_reuse_does_not_kill_other_devices(client, make_user):
    u = make_user("cora")
    other = login_with_phone(client, u["phone"])["auth"]
    client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]})
    assert client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]}).status_code == 401
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {other['access_token']}"})
    assert me.status_code == 200


def test_logout_revokes_refresh_token(client, make_user):
    u = make_user("dave")
    r = client.post("/api/auth/logout", json={"refresh_token": u["refresh"]}, headers=u["headers"])
    assert r.status_code == 204
    assert client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]}).status_code == 401


def test_username_is_optional_unique_and_validated(client, make_user):
    a = make_user("erin")
    b = make_user("frank")
    ok = client.patch("/api/users/me", json={"username": "@Erin_Dev"}, headers=a["headers"])
    assert ok.status_code == 200 and ok.json()["username"] == "erin_dev"

    taken = client.patch("/api/users/me", json={"username": "erin_dev"}, headers=b["headers"])
    assert taken.status_code == 409
    check = client.get("/api/users/check-username", params={"username": "erin_dev"}, headers=b["headers"]).json()
    assert check["available"] is False
    short = client.get("/api/users/check-username", params={"username": "abc"}, headers=b["headers"]).json()
    assert short["available"] is False and "5" in short["message"]
    assert client.patch("/api/users/me", json={"username": "1abcde"}, headers=b["headers"]).status_code == 422

    removed = client.patch("/api/users/me", json={"username": ""}, headers=a["headers"])
    assert removed.json()["username"] is None


def test_search_by_username_name_and_phone(client, make_user):
    a = make_user("gina")
    b = make_user("henry", username="henry_h")
    found = client.get("/api/users/search", params={"q": "@henr"}, headers=a["headers"]).json()
    assert [u["id"] for u in found] == [b["id"]]
    assert found[0]["phone"] is None  # other people's numbers stay private
    by_name = client.get("/api/users/search", params={"q": "Henry"}, headers=a["headers"]).json()
    assert [u["id"] for u in by_name] == [b["id"]]
    by_phone = client.get("/api/users/search", params={"q": b["phone"]}, headers=a["headers"]).json()
    assert [u["id"] for u in by_phone] == [b["id"]]
    assert client.get("/api/users/search", params={"q": "gina"}, headers=a["headers"]).json() == []


def test_profile_update(client, make_user):
    a = make_user("ivan")
    r = client.patch("/api/users/me", json={"first_name": "Ivan", "last_name": "Petrov", "bio": "hi"}, headers=a["headers"])
    assert r.status_code == 200
    assert r.json()["display_name"] == "Ivan Petrov"
    assert client.patch("/api/users/me", json={"first_name": "  "}, headers=a["headers"]).status_code == 422


def test_avatar_upload_requires_image(client, make_user):
    a = make_user("gina")
    bad = client.post(
        "/api/users/me/avatar", files={"file": ("x.png", b"not really a png", "image/png")}, headers=a["headers"]
    )
    assert bad.status_code == 400
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    ok = client.post("/api/users/me/avatar", files={"file": ("me.png", png, "image/png")}, headers=a["headers"])
    assert ok.status_code == 200
    url = ok.json()["avatar_url"]
    assert url.startswith("/uploads/avatars/")
    assert client.get(url).status_code == 200


def test_code_is_also_sent_to_open_sessions(client, make_user):
    u = make_user("kate")
    with client.websocket_connect(f"/ws?token={u['access']}") as ws:
        assert ws.receive_json()["type"] == "connected"
        ws.receive_json()  # own presence
        sent = client.post("/api/auth/send-code", json={"phone": u["phone"]}).json()
        assert sent["sent_to_app"] is True and sent["is_registered"] is True
        ev = ws.receive_json()
        assert ev["type"] == "login_code" and ev["data"]["code"] == sent["dev_code"]
