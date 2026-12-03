def _ws_events(client, user):
    ws = client.websocket_connect(f"/ws?token={user['access']}")
    sock = ws.__enter__()
    sock.receive_json()
    return ws, sock


def test_poll_flow(client, make_user):
    a, b, c = make_user("alice"), make_user("bob"), make_user("carl")
    gid = client.post("/api/chats/group", json={"title": "G", "member_ids": [b["id"], c["id"]]}, headers=a["headers"]).json()["id"]
    r = client.post(f"/api/chats/{gid}/polls", json={"question": "Lunch?", "options": ["Pizza", "Sushi", " "], "anonymous": False, "multiple": True}, headers=a["headers"])
    assert r.status_code == 201, r.text
    msg = r.json()
    assert msg["file_type"] == "poll" and msg["text"] == "Lunch?"
    poll = msg["poll"]
    assert [o["text"] for o in poll["options"]] == ["Pizza", "Sushi"] and poll["total_voters"] == 0

    ws, sock = _ws_events(client, c)
    try:
        v = client.post(f"/api/polls/{poll['id']}/vote", json={"option_ids": [0, 1]}, headers=b["headers"]).json()
        assert v["voted"] and v["total_voters"] == 1 and [o["chosen"] for o in v["options"]] == [True, True]
        ev = sock.receive_json()
        while ev["type"] != "poll_updated":
            ev = sock.receive_json()
        # carl's copy: counts but not chosen by him
        assert ev["data"]["poll"]["options"][0]["votes"] == 1 and ev["data"]["poll"]["options"][0]["chosen"] is False
        assert ev["data"]["poll"]["options"][0]["voters"] == [b["id"]]
    finally:
        ws.__exit__(None, None, None)

    hist = client.get(f"/api/chats/{gid}/messages", headers=b["headers"]).json()["items"]
    assert hist[-1]["poll"]["voted"] is True
    voters = client.get(f"/api/polls/{poll['id']}/voters", headers=c["headers"]).json()
    assert voters[1]["users"][0]["id"] == b["id"]
    # retract
    assert client.post(f"/api/polls/{poll['id']}/vote", json={"option_ids": []}, headers=b["headers"]).json()["total_voters"] == 0
    # close
    assert client.post(f"/api/polls/{poll['id']}/close", headers=b["headers"]).status_code == 403
    assert client.post(f"/api/polls/{poll['id']}/close", headers=a["headers"]).json()["closed"] is True
    assert client.post(f"/api/polls/{poll['id']}/vote", json={"option_ids": [0]}, headers=c["headers"]).status_code == 400


def test_quiz(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    cid = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    assert client.post(f"/api/chats/{cid}/polls", json={"question": "2+2", "options": ["3", "4"], "quiz": True}, headers=a["headers"]).status_code == 422
    msg = client.post(f"/api/chats/{cid}/polls", json={"question": "2+2", "options": ["3", "4"], "quiz": True, "correct_option": 1, "explanation": "math"}, headers=a["headers"]).json()
    pid = msg["poll"]["id"]
    assert msg["poll"]["correct_option"] is None  # hidden until you answer
    assert client.get(f"/api/polls/{pid}/voters", headers=b["headers"]).status_code == 403  # anonymous by default
    assert client.post(f"/api/polls/{pid}/vote", json={"option_ids": [0, 1]}, headers=b["headers"]).status_code == 400
    r = client.post(f"/api/polls/{pid}/vote", json={"option_ids": [0]}, headers=b["headers"]).json()
    assert r["correct_option"] == 1 and r["explanation"] == "math"
    assert client.post(f"/api/polls/{pid}/vote", json={"option_ids": [1]}, headers=b["headers"]).status_code == 400
    # forwarded as text
    saved = client.post("/api/chats/saved", headers=b["headers"]).json()["id"]
    fw = client.post("/api/messages/forward", json={"message_ids": [msg["id"]], "to_chat_id": saved}, headers=b["headers"]).json()
    assert fw[0]["text"] == "📊 2+2" and fw[0]["poll"] is None
