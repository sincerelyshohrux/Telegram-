def test_register_and_me(client, make_user):
    u = make_user("alice")
    r = client.get("/api/auth/me", headers=u["headers"])
    assert r.status_code == 200
    assert r.json()["username"] == "alice"
    assert "password_hash" not in r.json()


def test_username_is_case_insensitive_and_unique(client, make_user):
    make_user("Alice")
    r = client.post(
        "/api/auth/register",
        json={"username": "ALICE", "display_name": "A", "password": "secret123"},
    )
    assert r.status_code == 409
    assert "taken" in r.json()["detail"]


def test_register_validation_errors_are_readable(client):
    r = client.post("/api/auth/register", json={"username": "a!", "display_name": " ", "password": "1"})
    assert r.status_code == 422
    body = r.json()
    assert isinstance(body["detail"], str)
    fields = {e["field"] for e in body["errors"]}
    assert {"username", "display_name", "password"} <= fields


def test_login_success_and_failure(client, make_user):
    make_user("bob", password="hunter22")
    ok = client.post("/api/auth/login", json={"username": "@Bob", "password": "hunter22"})
    assert ok.status_code == 200
    assert ok.json()["access_token"]
    bad = client.post("/api/auth/login", json={"username": "bob", "password": "wrong-pass"})
    assert bad.status_code == 401
    unknown = client.post("/api/auth/login", json={"username": "nobody", "password": "whatever"})
    assert unknown.status_code == 401


def test_me_requires_valid_token(client):
    assert client.get("/api/auth/me").status_code == 401
    r = client.get("/api/auth/me", headers={"Authorization": "Bearer garbage"})
    assert r.status_code == 401


def test_refresh_rotates_and_detects_reuse(client, make_user):
    u = make_user("carol")
    r1 = client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]})
    assert r1.status_code == 200
    new_refresh = r1.json()["refresh_token"]
    assert new_refresh != u["refresh"]

    # Reusing the old (rotated) token is rejected and kills all sessions
    reuse = client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]})
    assert reuse.status_code == 401
    after = client.post("/api/auth/refresh", json={"refresh_token": new_refresh})
    assert after.status_code == 401


def test_logout_revokes_refresh_token(client, make_user):
    u = make_user("dave")
    r = client.post("/api/auth/logout", json={"refresh_token": u["refresh"]}, headers=u["headers"])
    assert r.status_code == 204
    r = client.post("/api/auth/refresh", json={"refresh_token": u["refresh"]})
    assert r.status_code == 401


def test_profile_update_and_search(client, make_user):
    a = make_user("erin")
    make_user("frank")
    r = client.patch("/api/users/me", json={"display_name": "Erin E", "bio": "hi"}, headers=a["headers"])
    assert r.status_code == 200
    assert r.json()["display_name"] == "Erin E"
    found = client.get("/api/users/search", params={"q": "fra"}, headers=a["headers"]).json()
    assert [u["username"] for u in found] == ["frank"]
    # you never find yourself
    assert client.get("/api/users/search", params={"q": "erin"}, headers=a["headers"]).json() == []


def test_avatar_upload_requires_image(client, make_user):
    a = make_user("gina")
    bad = client.post(
        "/api/users/me/avatar",
        files={"file": ("x.png", b"not really a png", "image/png")},
        headers=a["headers"],
    )
    assert bad.status_code == 400
    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
    ok = client.post(
        "/api/users/me/avatar", files={"file": ("me.png", png, "image/png")}, headers=a["headers"]
    )
    assert ok.status_code == 200
    url = ok.json()["avatar_url"]
    assert url.startswith("/uploads/avatars/")
    assert client.get(url).status_code == 200
