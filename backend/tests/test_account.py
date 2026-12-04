import io
import json
import zipfile


def test_change_phone(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    me = client.get("/api/auth/me", headers=a["headers"]).json()
    # someone else's number or your own is refused
    assert client.post("/api/account/phone/send-code", json={"phone": b["phone"]}, headers=a["headers"]).status_code == 400
    assert client.post("/api/account/phone/send-code", json={"phone": me["phone"]}, headers=a["headers"]).status_code == 400
    new = "+998901112233"
    sent = client.post("/api/account/phone/send-code", json={"phone": new}, headers=a["headers"])
    assert sent.status_code == 200, sent.text
    code = sent.json()["dev_code"]
    wrong = "0" * len(code) if code != "0" * len(code) else "1" * len(code)
    assert client.post("/api/account/phone", json={"phone": new, "code": wrong}, headers=a["headers"]).status_code == 400
    r = client.post("/api/account/phone", json={"phone": new, "code": code}, headers=a["headers"])
    assert r.status_code == 200 and r.json()["phone"] == new
    # the new number logs in to the same account
    code2 = client.post("/api/auth/send-code", json={"phone": new}).json()["dev_code"]
    signed = client.post("/api/auth/sign-in", json={"phone": new, "code": code2}).json()
    assert signed["status"] == "ok" and signed["auth"]["user"]["id"] == a["id"]


def test_delete_account(client, make_user):
    a, b, c = make_user("alice"), make_user("bob"), make_user("cat")
    chat = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()
    client.post(f"/api/chats/{chat['id']}/messages", json={"text": "remember me"}, headers=a["headers"])
    g = client.post("/api/chats/group", json={"title": "G", "member_ids": [b["id"], c["id"]]}, headers=a["headers"]).json()
    client.put("/api/auth/password", json={"new_password": "pw1234", "hint": ""}, headers=a["headers"])

    assert client.post("/api/account/delete", json={"confirm": "yes"}, headers=a["headers"]).status_code == 400
    assert client.post("/api/account/delete", json={"confirm": "DELETE", "password": "nope"}, headers=a["headers"]).status_code == 403
    assert client.post("/api/account/delete", json={"confirm": "DELETE", "password": "pw1234"}, headers=a["headers"]).status_code == 204

    assert client.get("/api/auth/me", headers=a["headers"]).status_code == 401
    # the messages stay, from a deleted account
    items = client.get(f"/api/chats/{chat['id']}/messages", headers=b["headers"]).json()["items"]
    assert items[-1]["text"] == "remember me" and items[-1]["sender_id"] is None
    # the group got a new admin
    grp = client.get(f"/api/chats/{g['id']}", headers=b["headers"]).json()
    assert any(m["role"] == "admin" for m in grp["members"])
    # the number can sign up again as a new account
    code = client.post("/api/auth/send-code", json={"phone": a["phone"]}).json()
    assert code["is_registered"] is False


def test_export(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()
    client.post(f"/api/chats/{chat['id']}/messages", json={"text": "hello export"}, headers=a["headers"])
    client.post(f"/api/chats/{chat['id']}/files", files={"file": ("note.txt", b"file body", "text/plain")}, headers=b["headers"])
    for media in (False, True):
        r = client.get(f"/api/account/export?media={str(media).lower()}", headers=a["headers"])
        assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
        zf = zipfile.ZipFile(io.BytesIO(r.content))
        names = zf.namelist()
        assert {"profile.json", "contacts.json", "chats.json", "README.txt"} <= set(names)
        assert json.loads(zf.read("profile.json"))["id"] == a["id"]
        index = json.loads(zf.read("chats.json"))
        entry = next(e for e in index if e["id"] == chat["id"])
        assert entry["title"] == "Bob" and entry["messages"] == 2
        msgs = json.loads(zf.read(entry["file"]))["messages"]
        assert msgs[0]["text"] == "hello export" and msgs[1]["file"]["name"] == "note.txt"
        if media:
            assert zf.read(msgs[1]["file"]["path"]) == b"file body"
        else:
            assert "path" not in msgs[1]["file"]
    assert client.get("/api/account/export").status_code == 401


def test_cannot_write_to_deleted_account(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()
    client.post("/api/account/delete", json={"confirm": "DELETE"}, headers=a["headers"])
    r = client.post(f"/api/chats/{chat['id']}/messages", json={"text": "hello?"}, headers=b["headers"])
    assert r.status_code == 403 and r.json()["detail"] == "This account was deleted"
    saved = client.post("/api/chats/saved", headers=b["headers"]).json()
    assert client.post(f"/api/chats/{saved['id']}/messages", json={"text": "note"}, headers=b["headers"]).status_code == 201
