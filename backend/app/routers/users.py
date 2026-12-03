import re

from fastapi import APIRouter, File, HTTPException, Query, UploadFile, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError

from app.config import settings
from app.core.deps import CurrentUser, DbSession
from app.models import Chat, User
from app.schemas import UsernameCheck, UserOut, UserUpdate
from app.schemas.user import PrivacyUpdate
from app.schemas.auth import normalize_phone
from app.schemas.user import normalize_username
from app.services import chat_service
from app.services.serializers import user_out
from app.services.storage import get_storage, key_from_url
from app.websocket.manager import manager

router = APIRouter(prefix="/api/users", tags=["users"])

PHONE_LIKE = re.compile(r"^\+?[\d\s\-()]{7,20}$")


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def _broadcast_profile(db: DbSession, user: User) -> None:
    contacts = await chat_service.contact_ids(db, user.id)
    await manager.send_to_users(contacts, "user_updated", user_out(user))
    await manager.send_to_user(user.id, "user_updated", user_out(user, include_phone=True))


async def _username_taken(db: DbSession, username: str, me_id: int) -> bool:
    res = await db.execute(select(User.id).where(User.username == username, User.id != me_id))
    if res.scalar_one_or_none() is not None:
        return True
    # users and public channels share one namespace
    res = await db.execute(select(Chat.id).where(Chat.username == username))
    return res.scalar_one_or_none() is not None


@router.get("/search", response_model=list[UserOut])
async def search_users(
    db: DbSession,
    user: CurrentUser,
    q: str = Query(min_length=1, max_length=64, description="Username, name or full phone number"),
    limit: int = Query(default=20, ge=1, le=50),
) -> list[UserOut]:
    term = q.strip()
    if not term:
        return []

    # A full phone number finds that exact account (like adding a contact in Telegram)
    if PHONE_LIKE.match(term) and sum(c.isdigit() for c in term) >= 7:
        try:
            phone = normalize_phone(term)
        except ValueError:
            return []
        res = await db.execute(select(User).where(User.phone == phone, User.id != user.id))
        return [user_out(u) for u in res.scalars().all()]

    uname = term.lstrip("@").lower()
    res = await db.execute(
        select(User)
        .where(
            User.id != user.id,
            or_(
                User.username.like(f"{_escape_like(uname)}%", escape="\\"),
                User.display_name.ilike(f"%{_escape_like(term)}%", escape="\\"),
            ),
        )
        .order_by(User.display_name)
        .limit(limit)
    )
    users = list(res.scalars().all())
    # exact username first, then username prefix matches, then name matches
    users.sort(
        key=lambda u: (
            u.username != uname,
            not (u.username or "").startswith(uname),
            u.display_name.lower(),
        )
    )
    return [user_out(u) for u in users]


@router.get("/check-username", response_model=UsernameCheck)
async def check_username(
    db: DbSession, user: CurrentUser, username: str = Query(min_length=1, max_length=40)
) -> UsernameCheck:
    try:
        name = normalize_username(username)
    except ValueError as e:
        return UsernameCheck(username=username, available=False, message=str(e))
    if await _username_taken(db, name, user.id):
        return UsernameCheck(username=name, available=False, message="This username is already taken")
    return UsernameCheck(username=name, available=True, message=f"{name} is available")


@router.get("/{user_id}", response_model=UserOut)
async def get_user(user_id: int, db: DbSession, me: CurrentUser) -> UserOut:
    target = await db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    return user_out(target, include_phone=target.id == me.id)


@router.patch("/me", response_model=UserOut)
async def update_me(data: UserUpdate, db: DbSession, user: CurrentUser) -> UserOut:
    if data.first_name is not None or data.last_name is not None:
        user.set_name(
            data.first_name if data.first_name is not None else user.first_name,
            data.last_name if data.last_name is not None else user.last_name,
        )
    if data.bio is not None:
        user.bio = data.bio
    if "birthday" in data.model_fields_set:
        user.birthday = data.birthday
    if "name_color" in data.model_fields_set:
        user.name_color = data.name_color
    if data.username is not None:
        new_username = data.username or None
        if new_username and await _username_taken(db, new_username, user.id):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This username is already taken")
        user.username = new_username
    try:
        await db.commit()
    except IntegrityError as e:
        await db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This username is already taken") from e
    await db.refresh(user)
    await _broadcast_profile(db, user)
    return user_out(user, include_phone=True)


@router.put("/me/privacy", response_model=UserOut)
async def update_privacy(data: PrivacyUpdate, db: DbSession, user: CurrentUser) -> UserOut:
    if data.last_seen is not None:
        user.last_seen_privacy = data.last_seen
    if data.phone is not None:
        user.phone_privacy = data.phone
    await db.commit()
    await db.refresh(user)
    await _broadcast_profile(db, user)
    # Others should immediately see you as offline/online according to the new setting
    contacts = await chat_service.contact_ids(db, user.id)
    public = user_out(user)
    await manager.send_to_users(
        contacts,
        "user_online" if public.is_online else "user_offline",
        {"user_id": user.id, "is_online": public.is_online, "last_seen_at": public.last_seen_at},
    )
    return user_out(user, include_phone=True)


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
    return user_out(user, include_phone=True)


@router.delete("/me/avatar", response_model=UserOut)
async def delete_avatar(db: DbSession, user: CurrentUser) -> UserOut:
    old_key = key_from_url(user.avatar_url)
    user.avatar_url = None
    await db.commit()
    await db.refresh(user)
    if old_key:
        await get_storage().delete(old_key)
    await _broadcast_profile(db, user)
    return user_out(user, include_phone=True)
