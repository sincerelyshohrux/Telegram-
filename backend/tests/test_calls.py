def connect(client, user):
    ws = client.websocket_connect(f"/ws?token={user['access']}")
    sock = ws.__enter__()
    assert sock.receive_json()["type"] == "connected"
    return ws, sock


def next_of(sock, *types):
    """Read events until one of the given types arrives (skips presence etc.)."""
    for _ in range(20):
        ev = sock.receive_json()
        if ev["type"] in types:
            return ev
    raise AssertionError(f"no {types}")


def test_call_flow_and_history(client, make_user):
    a, b = make_user("alice"), make_user("bob")
    chat_id = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    wa, sa = connect(client, a)
    wb, sb = connect(client, b)
    try:
        sa.send_json({"type": "call_start", "data": {"chat_id": chat_id, "video": True}})
        ringing = next_of(sa, "call_ringing")
        call_id = ringing["data"]["call"]["id"]
        assert ringing["data"]["peer"]["id"] == b["id"]
        incoming = next_of(sb, "call_incoming")
        assert incoming["data"]["call"]["is_video"] is True and incoming["data"]["peer"]["id"] == a["id"]

        sb.send_json({"type": "call_accept", "data": {"call_id": call_id}})
        assert next_of(sa, "call_accepted")["data"]["call"]["status"] == "active"

        sa.send_json({"type": "call_signal", "data": {"call_id": call_id, "signal": {"type": "offer", "sdp": "x"}}})
        relayed = next_of(sb, "call_signal")
        assert relayed["data"] == {"call_id": call_id, "data": {"type": "offer", "sdp": "x"}}
        sb.send_json({"type": "call_signal", "data": {"call_id": call_id, "signal": {"type": "answer", "sdp": "y"}}})
        assert next_of(sa, "call_signal")["data"]["data"]["type"] == "answer"

        sa.send_json({"type": "call_hangup", "data": {"call_id": call_id}})
        ended = next_of(sb, "call_ended")
        assert ended["data"]["call"]["status"] == "ended"
    finally:
        wb.__exit__(None, None, None)
        wa.__exit__(None, None, None)

    hist = client.get("/api/calls", headers=b["headers"]).json()
    assert hist[0]["direction"] == "incoming" and hist[0]["status"] == "ended" and hist[0]["is_video"]
    assert hist[0]["peer"]["id"] == a["id"] and hist[0]["duration"] is not None
    assert client.get("/api/calls", headers=a["headers"]).json()[0]["direction"] == "outgoing"
    assert client.get("/api/calls/config", headers=a["headers"]).json()["ice_servers"]


def test_decline_busy_and_rules(client, make_user):
    a, b, c = make_user("alice"), make_user("bob"), make_user("carl")
    ab = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    cb = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=c["headers"]).json()["id"]
    group = client.post("/api/chats/group", json={"title": "G", "member_ids": [b["id"]]}, headers=a["headers"]).json()["id"]
    wa, sa = connect(client, a)
    wb, sb = connect(client, b)
    wc, sc = connect(client, c)
    try:
        sa.send_json({"type": "call_start", "data": {"chat_id": group}})
        assert "private" in next_of(sa, "call_error")["data"]["detail"]

        sa.send_json({"type": "call_start", "data": {"chat_id": ab}})
        call_id = next_of(sa, "call_ringing")["data"]["call"]["id"]
        next_of(sb, "call_incoming")
        # bob is ringing -> carl gets "busy"
        sc.send_json({"type": "call_start", "data": {"chat_id": cb}})
        assert next_of(sc, "call_ended")["data"]["reason"] == "busy"
        # only the callee can accept
        sc.send_json({"type": "call_accept", "data": {"call_id": call_id}})
        assert next_of(sc, "call_ended")["data"]["reason"] == "unavailable"

        sb.send_json({"type": "call_decline", "data": {"call_id": call_id}})
        assert next_of(sa, "call_ended")["data"]["reason"] == "declined"
    finally:
        for w in (wc, wb, wa):
            w.__exit__(None, None, None)
    statuses = [h["status"] for h in client.get("/api/calls", headers=b["headers"]).json()]
    assert sorted(statuses) == ["busy", "declined"]


def test_unanswered_call_is_missed(client, make_user, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "CALL_RING_TIMEOUT_SECONDS", 0)
    a, b = make_user("alice"), make_user("bob")
    ab = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    wa, sa = connect(client, a)
    try:
        sa.send_json({"type": "call_start", "data": {"chat_id": ab}})
        next_of(sa, "call_ringing")
        assert next_of(sa, "call_ended")["data"]["reason"] == "no_answer"
    finally:
        wa.__exit__(None, None, None)
    assert client.get("/api/calls", headers=b["headers"]).json()[0]["status"] == "missed"
