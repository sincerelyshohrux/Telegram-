from tests.test_calls import connect, next_of


def test_group_call_flow(client, make_user):
    a, b, c, d = make_user("alice"), make_user("bob"), make_user("carl"), make_user("dan")
    gid = client.post("/api/chats/group", json={"title": "G", "member_ids": [b["id"], c["id"]]}, headers=a["headers"]).json()["id"]
    pid = client.post("/api/chats/private", json={"user_id": b["id"]}, headers=a["headers"]).json()["id"]
    wa, sa = connect(client, a)
    wb, sb = connect(client, b)
    wc, sc = connect(client, c)
    wd, sd = connect(client, d)
    try:
        sa.send_json({"type": "gc_join", "data": {"chat_id": pid}})
        assert "groups" in next_of(sa, "gc_error")["data"]["detail"]
        sd.send_json({"type": "gc_join", "data": {"chat_id": gid}})
        assert next_of(sd, "gc_error")["data"]["detail"] == "Chat not found"

        sa.send_json({"type": "gc_join", "data": {"chat_id": gid}})
        assert next_of(sa, "gc_joined")["data"]["participants"] == []
        st = next_of(sc, "gc_state")["data"]  # non-participants see the call is on
        assert st["active"] and [p["user"]["id"] for p in st["participants"]] == [a["id"]]
        assert client.get(f"/api/chats/{gid}/group-call", headers=c["headers"]).json()["active"] is True

        sb.send_json({"type": "gc_join", "data": {"chat_id": gid, "video": True}})
        joined = next_of(sb, "gc_joined")["data"]
        assert [p["user"]["id"] for p in joined["participants"]] == [a["id"]]
        peer = next_of(sa, "gc_peer_joined")["data"]
        assert peer["user"]["id"] == b["id"] and peer["video"] is True

        # signalling is relayed only to the addressed participant
        sb.send_json({"type": "gc_signal", "data": {"chat_id": gid, "to_user_id": a["id"], "signal": {"type": "offer", "sdp": "x"}}})
        sig = next_of(sa, "gc_signal")["data"]
        assert sig["from_user_id"] == b["id"] and sig["data"]["sdp"] == "x"

        sb.send_json({"type": "gc_update", "data": {"chat_id": gid, "muted": True}})
        assert next_of(sa, "gc_peer_updated")["data"]["muted"] is True

        sb.send_json({"type": "gc_leave", "data": {"chat_id": gid}})
        assert next_of(sa, "gc_peer_left")["data"]["user_id"] == b["id"]
    finally:
        for w in (wd, wc, wb):
            w.__exit__(None, None, None)
    wa.__exit__(None, None, None)  # last one out: the call ends
    assert client.get(f"/api/chats/{gid}/group-call", headers=b["headers"]).json()["active"] is False


def test_group_call_limit(client, make_user, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "GROUP_CALL_MAX", 1)
    a, b = make_user("alice"), make_user("bob")
    gid = client.post("/api/chats/group", json={"title": "G", "member_ids": [b["id"]]}, headers=a["headers"]).json()["id"]
    wa, sa = connect(client, a)
    wb, sb = connect(client, b)
    try:
        sa.send_json({"type": "gc_join", "data": {"chat_id": gid}})
        next_of(sa, "gc_joined")
        sb.send_json({"type": "gc_join", "data": {"chat_id": gid}})
        assert "full" in next_of(sb, "gc_error")["data"]["detail"]
    finally:
        wb.__exit__(None, None, None)
        wa.__exit__(None, None, None)
