"""Log in by QR code.

1. The new device calls POST /api/auth/qr and shows the returned link as a QR code.
2. On a phone that is already logged in, the camera opens that link; the page calls
   GET /api/auth/qr/{token}/info and POST /api/auth/qr/{token}/approve.
3. The new device polls POST /api/auth/qr/{token}/poll and receives its tokens once approved.
"""

import secrets
from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel
from sqlalchemy import select

from app.config import settings
from app.core.deps import CurrentUser, DbSession, client_info
from app.core.security import hash_token
from app.database import utcnow
from app.models import QrLogin, User
from app.schemas import TokenResponse
from app.services import auth_service

router = APIRouter(prefix="/api/auth/qr", tags=["auth"])


class QrCreated(BaseModel):
    token: str
    expires_at: datetime


class QrInfo(BaseModel):
    device: str
    ip: str
    created_at: datetime


class QrPoll(BaseModel):
    status: Literal["pending", "approved", "expired", "password_required"]
    auth: TokenResponse | None = None
    password_token: str | None = None
    password_hint: str | None = None


async def _find(db: DbSession, token: str) -> QrLogin | None:
    res = await db.execute(select(QrLogin).where(QrLogin.token_hash == hash_token(token)))
    return res.scalar_one_or_none()


@router.post("", response_model=QrCreated)
async def create_qr(db: DbSession, request: Request) -> QrCreated:
    device, ip = client_info(request)
    token = secrets.token_urlsafe(32)
    entry = QrLogin(
        token_hash=hash_token(token),
        device=device,
        ip=ip,
        expires_at=utcnow() + timedelta(seconds=settings.QR_LOGIN_TTL_SECONDS),
    )
    db.add(entry)
    await db.commit()
    return QrCreated(token=token, expires_at=entry.expires_at)


@router.post("/{token}/poll", response_model=QrPoll)
async def poll_qr(token: str, db: DbSession) -> QrPoll:
    entry = await _find(db, token)
    if entry is None or entry.status == "consumed":
        return QrPoll(status="expired")
    if entry.status == "approved" and entry.user_id is not None:
        user = await db.get(User, entry.user_id)
        if user is None:
            return QrPoll(status="expired")
        entry.status = "consumed"
        if user.password_hash:  # two-step verification still applies to the new device
            await db.commit()
            step = auth_service.password_step(user, entry.device, entry.ip)
            return QrPoll(status="password_required", password_token=step.password_token, password_hint=step.password_hint)
        auth = await auth_service.issue_tokens(db, user, device=entry.device, ip=entry.ip)  # commits
        return QrPoll(status="approved", auth=auth)
    if entry.expires_at <= utcnow():
        return QrPoll(status="expired")
    return QrPoll(status="pending")


async def _pending(db: DbSession, token: str) -> QrLogin:
    entry = await _find(db, token)
    if entry is None or entry.status != "pending" or entry.expires_at <= utcnow():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="This QR code has expired. Show a new one on the other device and scan again",
        )
    return entry


@router.get("/{token}/info", response_model=QrInfo)
async def qr_info(token: str, db: DbSession, _: CurrentUser) -> QrInfo:
    entry = await _pending(db, token)
    return QrInfo(device=entry.device or "Unknown device", ip=entry.ip, created_at=entry.created_at)


@router.post("/{token}/approve", status_code=status.HTTP_204_NO_CONTENT)
async def approve_qr(token: str, db: DbSession, user: CurrentUser) -> None:
    entry = await _pending(db, token)
    entry.status = "approved"
    entry.user_id = user.id
    # Give the new device a little time to pick up the approval
    entry.expires_at = max(entry.expires_at, utcnow() + timedelta(seconds=30))
    await db.commit()
