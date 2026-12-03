import io


def test_global_search_and_shared(client, make_user):
    a, b, c = make_user("alice"), make_user("bob"), make_user("carl")
    ab = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    ac = client.post("/api/chats/private", json={"user_id": c["id"]}, headers=a["headers"]).json()["id"]
    bc = client.post("/api/chats/private", json={"user_id": c["id"]}, headers=b["headers"]).json()["id"]
    client.post(f"/api/chats/{ab}/messages", json={"text": "Plov tonight? https://food.example"}, headers=a["headers"])
    client.post(f"/api/chats/{ac}/messages", json={"text": "I love plov"}, headers=c["headers"])
    client.post(f"/api/chats/{bc}/messages", json={"text": "secret plov recipe"}, headers=b["headers"])
    client.post(f"/api/chats/{ab}/files", files={"file": ("menu.pdf", io.BytesIO(b"%PDF"), "application/pdf")}, headers=b["headers"])

    hits = client.get("/api/search/messages", params={"q": "PLOV"}, headers=a["headers"]).json()
    assert {h["chat_id"] for h in hits} == {ab, ac}  # never chats you're not in
    assert hits[0]["text"] == "I love plov"  # newest first
    assert client.get("/api/search/messages", params={"q": "menu"}, headers=a["headers"]).json()[0]["file_name"] == "menu.pdf"

    assert [m["file_name"] for m in client.get(f"/api/chats/{ab}/shared", params={"kind": "files"}, headers=a["headers"]).json()] == ["menu.pdf"]
    links = client.get(f"/api/chats/{ab}/shared", params={"kind": "links"}, headers=a["headers"]).json()
    assert len(links) == 1 and "food.example" in links[0]["text"]
    assert client.get(f"/api/chats/{ab}/shared", params={"kind": "media"}, headers=a["headers"]).json() == []
    assert client.get(f"/api/chats/{bc}/shared", headers=a["headers"]).status_code == 403
