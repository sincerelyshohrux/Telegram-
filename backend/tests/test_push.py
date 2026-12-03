import os
import time

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from app.services import webpush

FCM = "https://fcm.googleapis.com/fcm/send/abc123"


def test_encryption_matches_rfc8291_example():
    # RFC 8291 section 5 / appendix A
    sender = ec.derive_private_key(
        int.from_bytes(webpush.b64u_decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"), "big"), ec.SECP256R1())
    out = webpush.encrypt(
        b"When I grow up, I want to be a watermelon",
        "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        "BTBZMqHH6r4Tts7J_aSIgg",
        _private=sender, _salt=webpush.b64u_decode("DGv6ra1nlYgDCS1FRnbzlw"),
    )
    assert webpush.b64u(out) == (
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8w"
        "EqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"
    )
    with pytest.raises(ValueError):
        webpush.encrypt(b"x" * 4000, "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
                        "BTBZMqHH6r4Tts7J_aSIgg")


def test_vapid_jwt(tmp_path, monkeypatch):
    monkeypatch.setattr(webpush.settings, "VAPID_KEY_FILE", str(tmp_path / "vapid.json"))
    monkeypatch.setattr(webpush, "_vapid", None)
    key = webpush.public_key()
    assert (tmp_path / "vapid.json").exists()
    monkeypatch.setattr(webpush, "_vapid", None)
    assert webpush.public_key() == key  # loaded back from the file
    auth = webpush.vapid_headers(FCM)["Authorization"]
    token = auth.split("t=")[1].split(",")[0]
    pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), webpush.b64u_decode(key))
    pem = pub.public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
    claims = jwt.decode(token, pem, algorithms=["ES256"], audience="https://fcm.googleapis.com")
    assert claims["sub"].startswith("mailto:") and claims["exp"] > time.time()
    assert auth.endswith(f"k={key}")


def _browser_keys():
    ua = ec.generate_private_key(ec.SECP256R1())
    pub = ua.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return {"p256dh": webpush.b64u(pub), "auth": webpush.b64u(os.urandom(16))}


@pytest.fixture
def sent(monkeypatch, tmp_path):
    monkeypatch.setattr(webpush.settings, "VAPID_KEY_FILE", str(tmp_path / "vapid.json"))
    monkeypatch.setattr(webpush, "_vapid", None)
    class Calls(list):
        status: dict

    calls = Calls()
    status = {"code": 201}

    async def fake_send(endpoint, p256dh, auth, payload, **kw):
        calls.append((endpoint, payload, kw))
        return status["code"]

    monkeypatch.setattr(webpush, "send", fake_send)
    calls.status = status
    return calls


def _wait(cond):
    for _ in range(100):
        if cond():
            return True
        time.sleep(0.02)
    return False


def test_subscribe_and_receive_pushes(client, make_user, sent):
    a = make_user("alice")
    b = make_user("bob")
    assert client.get("/api/push/key", headers=b["headers"]).json()["public_key"]
    keys = _browser_keys()
    # Only real push services: no requests to arbitrary/internal URLs
    for bad in ("http://fcm.googleapis.com/x", "https://127.0.0.1/x", "https://evil.example.com/x",
                "https://fcm.googleapis.com.evil.com/x"):
        r = client.post("/api/push/subscribe", json={"endpoint": bad, "keys": keys}, headers=b["headers"])
        assert r.status_code == 400, bad
    bad_keys = {"p256dh": "A" * 87, "auth": "B" * 22}
    assert client.post("/api/push/subscribe", json={"endpoint": FCM, "keys": bad_keys}, headers=b["headers"]).status_code == 400
    assert client.post("/api/push/subscribe", json={"endpoint": FCM, "keys": keys}, headers=b["headers"]).status_code == 204

    chat = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()
    client.post(f"/api/chats/{chat['id']}/messages", json={"text": "**Hi** Bob"}, headers=a["headers"])
    assert _wait(lambda: len(sent) == 1)
    endpoint, payload, kw = sent[0]
    assert endpoint == FCM
    assert payload["title"] == "Alice" and payload["body"] == "Hi Bob" and payload["url"] == f"/c/{chat['id']}"
    assert kw["topic"] == f"chat-{chat['id']}"

    # silent messages and muted chats don't push; the sender never gets one
    client.post(f"/api/chats/{chat['id']}/messages", json={"text": "shh", "silent": True}, headers=a["headers"])
    client.post(f"/api/chats/{chat['id']}/mute", json={"seconds": 0}, headers=b["headers"])  # 0 = forever
    client.post(f"/api/chats/{chat['id']}/messages", json={"text": "muted"}, headers=a["headers"])
    client.post(f"/api/chats/{chat['id']}/mute", json={"seconds": None}, headers=b["headers"])  # unmute
    client.post(f"/api/chats/{chat['id']}/messages", json={"text": "back"}, headers=a["headers"])
    assert _wait(lambda: len(sent) == 2)
    time.sleep(0.1)
    assert [p["body"] for _, p, _ in sent] == ["Hi Bob", "back"]

    # no preview: just "New message"
    client.post("/api/push/subscribe", json={"endpoint": FCM, "keys": keys, "preview": False}, headers=b["headers"])
    client.post(f"/api/chats/{chat['id']}/messages", json={"text": "secret"}, headers=a["headers"])
    assert _wait(lambda: len(sent) == 3)
    assert sent[2][1]["body"] == "New message"

    # group messages say who wrote
    g = client.post("/api/chats/group", json={"title": "Team", "member_ids": [b["id"]]}, headers=a["headers"]).json()
    client.post("/api/push/subscribe", json={"endpoint": FCM, "keys": keys}, headers=b["headers"])
    client.post(f"/api/chats/{g['id']}/messages", json={"text": "standup?"}, headers=a["headers"])
    assert _wait(lambda: len(sent) == 4)
    assert sent[3][1]["title"] == "Team" and sent[3][1]["body"] == "Alice: standup?"

    # an expired subscription (410) is removed
    sent.status["code"] = 410
    client.post(f"/api/chats/{chat['id']}/messages", json={"text": "gone"}, headers=a["headers"])
    assert _wait(lambda: len(sent) == 5)
    sent.status["code"] = 201
    time.sleep(0.1)
    client.post(f"/api/chats/{chat['id']}/messages", json={"text": "after"}, headers=a["headers"])
    time.sleep(0.2)
    assert len(sent) == 5


def test_no_push_while_connected_or_after_logout(client, make_user, sent):
    a = make_user("alice")
    b = make_user("bob")
    client.post("/api/push/subscribe", json={"endpoint": FCM, "keys": _browser_keys()}, headers=b["headers"])
    chat = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()
    with client.websocket_connect(f"/ws?token={b['access']}") as ws:
        ws.receive_json()  # hello / presence
        client.post(f"/api/chats/{chat['id']}/messages", json={"text": "you're online"}, headers=a["headers"])
        time.sleep(0.2)
        assert sent == []
    # unsubscribing stops pushes
    client.post("/api/push/unsubscribe", json={"endpoint": FCM}, headers=b["headers"])
    client.post(f"/api/chats/{chat['id']}/messages", json={"text": "x"}, headers=a["headers"])
    time.sleep(0.2)
    assert sent == []
    # a logged-out session gets nothing either
    client.post("/api/push/subscribe", json={"endpoint": FCM, "keys": _browser_keys()}, headers=b["headers"])
    client.post("/api/auth/logout", json={"refresh_token": b["refresh"]}, headers=b["headers"])
    client.post(f"/api/chats/{chat['id']}/messages", json={"text": "y"}, headers=a["headers"])
    time.sleep(0.2)
    assert sent == []
