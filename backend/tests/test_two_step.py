def _code(client, phone):
    return client.post("/api/auth/send-code", json={"phone": phone}).json()["dev_code"]


def test_two_step_verification(client, make_user):
    from app.services import auth_service

    auth_service._password_failures.clear()
    a = make_user("alice")
    assert client.get("/api/auth/password", headers=a["headers"]).json() == {"enabled": False, "hint": ""}
    assert client.put("/api/auth/password", json={"new_password": "abc", "hint": ""}, headers=a["headers"]).status_code == 422
    assert client.put("/api/auth/password", json={"new_password": "secret1", "hint": "secret1"}, headers=a["headers"]).status_code == 400
    assert client.put("/api/auth/password", json={"new_password": "secret1", "hint": "pet"}, headers=a["headers"]).status_code == 204
    assert client.get("/api/auth/password", headers=a["headers"]).json() == {"enabled": True, "hint": "pet"}

    # login now needs the password after the code
    r = client.post("/api/auth/sign-in", json={"phone": a["phone"], "code": _code(client, a["phone"])}).json()
    assert r["status"] == "password_required" and r["auth"] is None and r["password_hint"] == "pet"
    bad = client.post("/api/auth/check-password", json={"password_token": r["password_token"], "password": "nope"})
    assert bad.status_code == 400
    ok = client.post("/api/auth/check-password", json={"password_token": r["password_token"], "password": "secret1"})
    assert ok.status_code == 200 and ok.json()["user"]["id"] == a["id"]
    assert client.post("/api/auth/check-password", json={"password_token": "garbage-token", "password": "secret1"}).status_code == 401

    # change needs the current password; turning off too
    assert client.put("/api/auth/password", json={"current_password": "wrong", "new_password": "other12"}, headers=a["headers"]).status_code == 400
    assert client.put("/api/auth/password", json={"current_password": "secret1", "new_password": None}, headers=a["headers"]).status_code == 204
    r = client.post("/api/auth/sign-in", json={"phone": a["phone"], "code": _code(client, a["phone"])}).json()
    assert r["status"] == "ok"


def test_password_attempts_are_limited(client, make_user):
    from app.services import auth_service

    auth_service._password_failures.clear()
    a = make_user("alice")
    client.put("/api/auth/password", json={"new_password": "secret1"}, headers=a["headers"])
    token = client.post("/api/auth/sign-in", json={"phone": a["phone"], "code": _code(client, a["phone"])}).json()["password_token"]
    for _ in range(5):
        assert client.post("/api/auth/check-password", json={"password_token": token, "password": "x"}).status_code == 400
    assert client.post("/api/auth/check-password", json={"password_token": token, "password": "secret1"}).status_code == 429
    auth_service._password_failures.clear()


def test_qr_login_asks_password(client, make_user):
    a = make_user("alice")
    client.put("/api/auth/password", json={"new_password": "secret1"}, headers=a["headers"])
    qr = client.post("/api/auth/qr").json()
    assert client.post(f"/api/auth/qr/{qr['token']}/approve", headers=a["headers"]).status_code == 204
    poll = client.post(f"/api/auth/qr/{qr['token']}/poll").json()
    assert poll["status"] == "password_required" and poll["auth"] is None and poll["password_token"]
