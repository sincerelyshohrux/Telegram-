import json
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import or_, select

from app.config import settings
from app.core.deps import CurrentUser, DbSession
from app.models import Call, User
from app.schemas import UserOut
from app.services.serializers import user_out

router = APIRouter(prefix="/api/calls", tags=["calls"])


class CallHistoryItem(BaseModel):
    id: int
    chat_id: int | None
    peer: UserOut | None
    direction: Literal["outgoing", "incoming"]
    is_video: bool
    status: str
    started_at: datetime
    duration: int | None


@router.get("/config")
async def call_config(_: CurrentUser) -> dict:
    """ICE (STUN/TURN) servers the browser should use for calls."""
    try:
        servers = json.loads(settings.ICE_SERVERS)
    except json.JSONDecodeError:
        servers = []
    return {"ice_servers": servers}


@router.get("", response_model=list[CallHistoryItem])
async def call_history(
    db: DbSession, user: CurrentUser, limit: int = Query(default=100, ge=1, le=200)
) -> list[CallHistoryItem]:
    res = await db.execute(
        select(Call)
        .where(or_(Call.caller_id == user.id, Call.callee_id == user.id))
        .order_by(Call.started_at.desc(), Call.id.desc())
        .limit(limit)
    )
    items = list(res.scalars().all())
    peer_ids = {c.callee_id if c.caller_id == user.id else c.caller_id for c in items}
    peers = {}
    if peer_ids:
        pres = await db.execute(select(User).where(User.id.in_(peer_ids)))
        peers = {u.id: u for u in pres.scalars().all()}
    from app.services.contacts import contact_names

    names = await contact_names(db, user.id, peer_ids)
    out = []
    for c in items:
        outgoing = c.caller_id == user.id
        peer = peers.get(c.callee_id if outgoing else c.caller_id)
        duration = int((c.ended_at - c.answered_at).total_seconds()) if c.answered_at and c.ended_at else None
        out.append(
            CallHistoryItem(
                id=c.id,
                chat_id=c.chat_id,
                peer=user_out(peer).model_copy(update={"display_name": names[peer.id]}) if peer and peer.id in names
                else (user_out(peer) if peer else None),
                direction="outgoing" if outgoing else "incoming",
                is_video=c.is_video,
                status=c.status,
                started_at=c.started_at,
                duration=duration,
            )
        )
    return out



gc_router = APIRouter(tags=["calls"])


@gc_router.get("/api/chats/{chat_id}/group-call")
async def group_call_state(chat_id: int, db: DbSession, user: CurrentUser) -> dict:
    """Is a group voice/video chat running here, and who is in it."""
    from app.services import chat_service
    from app.services.group_calls import group_calls

    await chat_service.require_member(db, chat_id, user.id)
    return group_calls.state(chat_id)
