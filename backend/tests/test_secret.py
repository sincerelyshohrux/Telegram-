import base64
import os

from tests.conftest import login_with_phone


def fake_key() -> str:
    return base64.b64encode(b"\x04" + os.urandom(64)).decode()


def second_device(client, user):
    body = login_with_phone(client, user["phone"])
    return {"Authorization": f"Bearer {body['auth']['access_token']}"}


def key_id(client, headers, pub=None):
    r = client.post("/api/secret/keys", json={"public_key": pub or fake_key()}, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_secret_chat_flow(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    b2 = second_device(client, b)
    ka, kb = key_id(client, a["headers"]), key_id(client, b["headers"])

    # bad keys are refused
    assert client.post("/api/secret/keys", json={"public_key": "x" * 90}, headers=a["headers"]).status_code == 422
    # someone else's key can't be used
    assert client.post("/api/secret/chats", json={"user_id": b["id"], "key_id": kb}, headers=a["headers"]).status_code == 400

    r = client.post("/api/secret/chats", json={"user_id": b["id"], "key_id": ka}, headers=a["headers"])
    assert r.status_code == 201, r.text
    chat = r.json()
    assert chat["type"] == "secret" and chat["secret"]["state"] == "pending" and chat["secret"]["is_initiator"]
    cid = chat["id"]

    # the invitation shows on every one of Bob's devices
    assert any(c["id"] == cid for c in client.get("/api/chats", headers=b["headers"]).json())
    assert any(c["id"] == cid for c in client.get("/api/chats", headers=b2).json())
    # nothing can be sent while it's pending
    assert client.post(f"/api/chats/{cid}/messages", json={"encrypted": "abc"}, headers=a["headers"]).status_code == 403

    # the initiator can't accept their own invitation
    assert client.post(f"/api/secret/chats/{cid}/accept", json={"key_id": ka}, headers=a["headers"]).status_code == 400
    r = client.post(f"/api/secret/chats/{cid}/accept", json={"key_id": kb}, headers=b["headers"])
    assert r.status_code == 200 and r.json()["secret"]["state"] == "active"
    assert r.json()["secret"]["peer_public_key"]
    # accepted on one device → gone from the other
    assert not any(c["id"] == cid for c in client.get("/api/chats", headers=b2).json())

    # only ciphertext goes in
    assert client.post(f"/api/chats/{cid}/messages", json={"text": "plain"}, headers=a["headers"]).status_code == 400
    assert client.post(f"/api/chats/{cid}/messages", json={"text": "x", "encrypted": "abc"}, headers=a["headers"]).status_code == 400
    sent = client.post(f"/api/chats/{cid}/messages", json={"encrypted": "Y2lwaGVy"}, headers=a["headers"])
    assert sent.status_code == 201, sent.text
    mid = sent.json()["id"]
    items = client.get(f"/api/chats/{cid}/messages", headers=b["headers"]).json()["items"]
    assert items[-1]["encrypted"] == "Y2lwaGVy" and not items[-1]["text"]
    # Bob's other device can't post to it
    assert client.post(f"/api/chats/{cid}/messages", json={"encrypted": "abc"}, headers=b2).status_code == 403

    # no edit, no forward
    assert client.patch(f"/api/messages/{mid}", json={"text": "hi"}, headers=a["headers"]).status_code == 400
    pv = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()
    fw = client.post(f"/api/chats/{pv['id']}/forward", json={"message_ids": [mid]}, headers=a["headers"])
    assert fw.status_code in (400, 404, 422)
    # and encrypted is refused in ordinary chats
    assert client.post(f"/api/chats/{pv['id']}/messages", json={"encrypted": "abc"}, headers=a["headers"]).status_code == 400

    # encrypted files: the server sees only a blob
    up = client.post(
        f"/api/chats/{cid}/files",
        files={"file": ("photo.png", b"\x00" * 40, "application/octet-stream")},
        data={"encrypted": "bWV0YQ=="},
        headers=a["headers"],
    )
    assert up.status_code == 201, up.text
    assert up.json()["file_name"] == "encrypted" and up.json()["encrypted"] == "bWV0YQ=="
    no_meta = client.post(
        f"/api/chats/{cid}/files", files={"file": ("p.png", b"\x00" * 4, "image/png")}, headers=a["headers"],
    )
    assert no_meta.status_code == 400

    # deleting removes it for both
    assert client.delete(f"/api/secret/chats/{cid}", headers=b["headers"]).status_code == 204
    assert not any(c["id"] == cid for c in client.get("/api/chats", headers=a["headers"]).json())


def test_logout_closes_secret_chats(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    ka, kb = key_id(client, a["headers"]), key_id(client, b["headers"])
    cid = client.post("/api/secret/chats", json={"user_id": b["id"], "key_id": ka}, headers=a["headers"]).json()["id"]
    client.post(f"/api/secret/chats/{cid}/accept", json={"key_id": kb}, headers=b["headers"])
    assert client.post("/api/auth/logout", json={"refresh_token": a["refresh"]}, headers=a["headers"]).status_code in (200, 204)
    chat = next(c for c in client.get("/api/chats", headers=b["headers"]).json() if c["id"] == cid)
    assert chat["secret"]["state"] == "closed"
    assert client.post(f"/api/chats/{cid}/messages", json={"encrypted": "abc"}, headers=b["headers"]).status_code == 403


def test_secret_chat_blocked(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    ka = key_id(client, a["headers"])
    client.post(f"/api/users/{a['id']}/block", headers=b["headers"])
    assert client.post("/api/secret/chats", json={"user_id": b["id"], "key_id": ka}, headers=a["headers"]).status_code == 403
    assert client.post("/api/secret/chats", json={"user_id": a["id"], "key_id": ka}, headers=a["headers"]).status_code == 400
