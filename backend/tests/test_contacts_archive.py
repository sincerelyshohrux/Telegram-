def test_contacts(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    r = client.post("/api/contacts", json={"first_name": "Bobby", "last_name": "B", "phone": b["phone"], "note": "gym"}, headers=a["headers"])
    assert r.status_code == 201, r.text
    assert r.json()["user"]["id"] == b["id"] and r.json()["note"] == "gym"
    assert client.post("/api/contacts", json={"first_name": "X", "phone": "+998901119999"}, headers=a["headers"]).status_code == 404
    assert client.post("/api/contacts", json={"first_name": "Me", "phone": a["phone"]}, headers=a["headers"]).status_code == 400
    assert client.post("/api/contacts", json={"first_name": " ", "phone": b["phone"]}, headers=a["headers"]).status_code == 422

    # chat title and call history use the saved name (only for the owner)
    chat = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()
    assert chat["title"] == "Bobby B"
    assert client.get(f"/api/chats/{chat['id']}", headers=b["headers"]).json()["title"] == "Alice"

    r = client.put(f"/api/contacts/{b['id']}", json={"first_name": "Robert"}, headers=a["headers"])
    assert r.json()["first_name"] == "Robert" and r.json()["note"] == ""
    assert [c["first_name"] for c in client.get("/api/contacts", headers=a["headers"]).json()] == ["Robert"]
    assert client.delete(f"/api/contacts/{b['id']}", headers=a["headers"]).status_code == 204
    assert client.get("/api/contacts", headers=a["headers"]).json() == []
    assert client.get(f"/api/chats/{chat['id']}", headers=a["headers"]).json()["title"] == "Bob"


def test_archive(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    cid = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    r = client.post(f"/api/chats/{cid}/archive", json={"archived": True}, headers=a["headers"])
    assert r.status_code == 200 and r.json()["archived"] is True
    assert client.get(f"/api/chats/{cid}", headers=b["headers"]).json()["archived"] is False  # only for me
    # a new message from bob brings it back
    client.post(f"/api/chats/{cid}/messages", json={"text": "hey"}, headers=b["headers"])
    assert client.get(f"/api/chats/{cid}", headers=a["headers"]).json()["archived"] is False
    # my own messages keep it archived
    client.post(f"/api/chats/{cid}/archive", json={"archived": True}, headers=a["headers"])
    client.post(f"/api/chats/{cid}/messages", json={"text": "yo"}, headers=a["headers"])
    assert client.get(f"/api/chats/{cid}", headers=a["headers"]).json()["archived"] is True
