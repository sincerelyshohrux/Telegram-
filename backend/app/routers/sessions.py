from datetime import datetime

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy import select, update

from app.core.deps import CurrentUser, DbSession, current_session_id
from app.database import utcnow
from app.models import RefreshToken
from app.services import auth_service
from app.websocket.manager import manager

router = APIRouter(prefix="/api/sessions", tags=["sessions"])


class SessionOut(BaseModel):
    id: str
    device: str
    ip: str
    started_at: datetime
    last_active_at: datetime
    is_current: bool
    is_online: bool


@router.get("", response_model=list[SessionOut])
async def list_sessions(db: DbSession, user: CurrentUser, request: Request) -> list[SessionOut]:
    """Active devices: one entry per login, newest activity first."""
    res = await db.execute(
        select(RefreshToken)
        .where(
            RefreshToken.user_id == user.id,
            RefreshToken.revoked.is_(False),
            RefreshToken.expires_at > utcnow(),
        )
        .order_by(RefreshToken.created_at.desc())
    )
    current = current_session_id(request)
    seen: dict[str, SessionOut] = {}
    for t in res.scalars().all():
        if t.session_id in seen:
            continue
        seen[t.session_id] = SessionOut(
            id=t.session_id,
            device=t.device or "Unknown device",
            ip=t.ip,
            started_at=t.session_started_at,
            last_active_at=t.created_at,
            is_current=t.session_id == current,
            is_online=manager.session_online(user.id, t.session_id),
        )
    return sorted(seen.values(), key=lambda s: (not s.is_current, -s.last_active_at.timestamp()))


@router.delete("/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def terminate_session(session_id: str, db: DbSession, user: CurrentUser, request: Request) -> None:
    if session_id == current_session_id(request):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Use Log Out to end this session")
    if not await auth_service.revoke_session(db, user.id, session_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Session not found")


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def terminate_other_sessions(db: DbSession, user: CurrentUser, request: Request) -> None:
    current = current_session_id(request)
    res = await db.execute(
        select(RefreshToken.session_id)
        .where(
            RefreshToken.user_id == user.id,
            RefreshToken.revoked.is_(False),
            RefreshToken.session_id != current,
        )
        .distinct()
    )
    others = list(res.scalars().all())
    await db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user.id, RefreshToken.session_id != current)
        .values(revoked=True)
    )
    await db.commit()
    for sid in others:
        await manager.close_session(user.id, sid)
