def test_qr_login_flow(client, make_user):
    u = make_user("alice")
    qr = client.post("/api/auth/qr").json()
    token = qr["token"]
    assert client.post(f"/api/auth/qr/{token}/poll").json() == {"status": "pending", "auth": None}

    # the logged-in phone needs auth to see / approve
    assert client.get(f"/api/auth/qr/{token}/info").status_code == 401
    info = client.get(f"/api/auth/qr/{token}/info", headers=u["headers"]).json()
    assert "device" in info
    assert client.post(f"/api/auth/qr/{token}/approve", headers=u["headers"]).status_code == 204

    res = client.post(f"/api/auth/qr/{token}/poll").json()
    assert res["status"] == "approved"
    assert res["auth"]["user"]["id"] == u["id"]
    new_headers = {"Authorization": f"Bearer {res['auth']['access_token']}"}
    assert client.get("/api/auth/me", headers=new_headers).status_code == 200
    assert len(client.get("/api/sessions", headers=u["headers"]).json()) == 2

    # single use
    assert client.post(f"/api/auth/qr/{token}/poll").json()["status"] == "expired"
    assert client.post(f"/api/auth/qr/{token}/approve", headers=u["headers"]).status_code == 404


def test_qr_expires(client, make_user, monkeypatch):
    from app.config import settings

    u = make_user("bob")
    monkeypatch.setattr(settings, "QR_LOGIN_TTL_SECONDS", -1)
    token = client.post("/api/auth/qr").json()["token"]
    assert client.post(f"/api/auth/qr/{token}/poll").json()["status"] == "expired"
    assert client.post(f"/api/auth/qr/{token}/approve", headers=u["headers"]).status_code == 404
    assert client.post("/api/auth/qr/unknown-token/poll").json()["status"] == "expired"
