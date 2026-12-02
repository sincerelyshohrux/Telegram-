from fastapi import APIRouter, File, HTTPException, Query, UploadFile, status
from sqlalchemy import or_, select

from app.config import settings
from app.core.deps import CurrentUser, DbSession
from app.models import User
from app.schemas import UserOut, UserUpdate
from app.services import chat_service
from app.services.serializers import user_out
from app.services.storage import get_storage, key_from_url
from app.websocket.manager import manager

router = APIRouter(prefix="/api/users", tags=["users"])


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def _broadcast_profile(db: DbSession, user: User) -> None:
    contacts = await chat_service.contact_ids(db, user.id)
    payload = user_out(user)
    await manager.send_to_users(contacts | {user.id}, "user_updated", payload)


@router.get("/search", response_model=list[UserOut])
async def search_users(
    db: DbSession,
    user: CurrentUser,
    q: str = Query(min_length=1, max_length=64, description="Username (or part of it)"),
    limit: int = Query(default=20, ge=1, le=50),
) -> list[UserOut]:
    term = q.strip().lstrip("@").lower()
    if not term:
        return []
    pattern = f"{_escape_like(term)}%"
    contains = f"%{_escape_like(term)}%"
    res = await db.execute(
        select(User)
        .where(
            User.id != user.id,
            or_(
                User.username.like(pattern, escape="\\"),
                User.display_name.ilike(contains, escape="\\"),
            ),
        )
        .order_by(User.username)
        .limit(limit)
    )
    users = list(res.scalars().all())
    # exact username match first, then prefix matches
    users.sort(key=lambda u: (u.username != term, not u.username.startswith(term), u.username))
    return [user_out(u) for u in users]


@router.get("/{user_id}", response_model=UserOut)
async def get_user(user_id: int, db: DbSession, _: CurrentUser) -> UserOut:
    target = await db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return user_out(target)


@router.patch("/me", response_model=UserOut)
async def update_me(data: UserUpdate, db: DbSession, user: CurrentUser) -> UserOut:
    if data.display_name is not None:
        user.display_name = data.display_name
    if data.bio is not None:
        user.bio = data.bio
    await db.commit()
    await db.refresh(user)
    await _broadcast_profile(db, user)
    return user_out(user)


@router.post("/me/avatar", response_model=UserOut)
async def upload_avatar(db: DbSession, user: CurrentUser, file: UploadFile = File(...)) -> UserOut:
    storage = get_storage()
    stored = await storage.save(file, "avatars", settings.max_avatar_bytes)
    if not stored.is_image:
        await storage.delete(stored.key)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Avatar must be an image (JPG, PNG, GIF or WEBP)",
        )
    old_key = key_from_url(user.avatar_url)
    user.avatar_url = stored.url
    await db.commit()
    await db.refresh(user)
    if old_key:
        await storage.delete(old_key)
    await _broadcast_profile(db, user)
    return user_out(user)


@router.delete("/me/avatar", response_model=UserOut)
async def delete_avatar(db: DbSession, user: CurrentUser) -> UserOut:
    old_key = key_from_url(user.avatar_url)
    user.avatar_url = None
    await db.commit()
    await db.refresh(user)
    if old_key:
        await get_storage().delete(old_key)
    await _broadcast_profile(db, user)
    return user_out(user)
