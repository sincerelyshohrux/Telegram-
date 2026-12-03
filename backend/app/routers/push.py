"""Web Push subscriptions for the current device."""

from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, select

from app.config import settings
from app.core.deps import CurrentUser, DbSession, current_session_id
from app.models import PushSubscription
from app.services import webpush
from app.services.push import endpoint_allowed

router = APIRouter(prefix="/api/push", tags=["push"])


class PushKey(BaseModel):
    enabled: bool
    public_key: str | None


class SubscriptionKeys(BaseModel):
    p256dh: str = Field(min_length=80, max_length=128)
    auth: str = Field(min_length=16, max_length=64)


class SubscriptionIn(BaseModel):
    endpoint: str = Field(min_length=10, max_length=1024)
    keys: SubscriptionKeys
    preview: bool = True


class Unsubscribe(BaseModel):
    endpoint: str = Field(max_length=1024)


@router.get("/key", response_model=PushKey)
async def push_key(user: CurrentUser) -> PushKey:
    if not settings.PUSH_ENABLED:
        return PushKey(enabled=False, public_key=None)
    return PushKey(enabled=True, public_key=webpush.public_key())


@router.post("/subscribe", status_code=status.HTTP_204_NO_CONTENT)
async def subscribe(data: SubscriptionIn, request: Request, db: DbSession, user: CurrentUser) -> None:
    if not settings.PUSH_ENABLED:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Push notifications are turned off on this server")
    if not endpoint_allowed(data.endpoint):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported push service")
    try:
        webpush.encrypt(b"x", data.keys.p256dh, data.keys.auth)  # validates the keys
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid subscription keys") from e
    session_id = current_session_id(request)
    sub = (await db.execute(select(PushSubscription).where(PushSubscription.endpoint == data.endpoint))).scalar_one_or_none()
    if sub is None:
        sub = PushSubscription(endpoint=data.endpoint, user_id=user.id, session_id=session_id,
                               p256dh=data.keys.p256dh, auth=data.keys.auth, preview=data.preview)
        db.add(sub)
    else:  # same browser: now belongs to whoever is logged in there
        sub.user_id, sub.session_id = user.id, session_id
        sub.p256dh, sub.auth, sub.preview = data.keys.p256dh, data.keys.auth, data.preview
    # One subscription per session (a browser that resubscribed got a new endpoint)
    await db.execute(delete(PushSubscription).where(
        PushSubscription.session_id == session_id, PushSubscription.endpoint != data.endpoint))
    await db.commit()


@router.post("/unsubscribe", status_code=status.HTTP_204_NO_CONTENT)
async def unsubscribe(data: Unsubscribe, db: DbSession, user: CurrentUser) -> None:
    await db.execute(delete(PushSubscription).where(
        PushSubscription.endpoint == data.endpoint, PushSubscription.user_id == user.id))
    await db.commit()
