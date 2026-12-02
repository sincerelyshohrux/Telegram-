from fastapi import HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import (
    create_access_token,
    generate_refresh_token,
    hash_password,
    hash_token,
    refresh_token_expiry,
    verify_password,
)
from app.database import utcnow
from app.models import RefreshToken, User
from app.schemas import RegisterRequest, TokenResponse
from app.services.serializers import user_out

# Used to keep login timing similar for unknown usernames
_DUMMY_HASH = hash_password("timing-attack-dummy-password")


async def issue_tokens(db: AsyncSession, user: User) -> TokenResponse:
    raw = generate_refresh_token()
    db.add(RefreshToken(user_id=user.id, token_hash=hash_token(raw), expires_at=refresh_token_expiry()))
    await db.commit()
    return TokenResponse(
        access_token=create_access_token(user.id),
        refresh_token=raw,
        user=user_out(user),
    )


async def register_user(db: AsyncSession, data: RegisterRequest) -> User:
    existing = await db.execute(select(User.id).where(User.username == data.username))
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This username is already taken")
    user = User(
        username=data.username,
        display_name=data.display_name,
        password_hash=hash_password(data.password),
        bio="",
    )
    db.add(user)
    try:
        await db.commit()
    except IntegrityError as e:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="This username is already taken"
        ) from e
    await db.refresh(user)
    return user


async def authenticate(db: AsyncSession, username: str, password: str) -> User:
    res = await db.execute(select(User).where(User.username == username))
    user = res.scalar_one_or_none()
    if user is None:
        verify_password(password, _DUMMY_HASH)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password")
    if not verify_password(password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password")
    return user


async def rotate_refresh_token(db: AsyncSession, raw_token: str) -> TokenResponse:
    res = await db.execute(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)))
    token = res.scalar_one_or_none()
    invalid = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired, please log in again"
    )
    if token is None:
        raise invalid
    if token.revoked:
        # Reuse of a rotated token: possible theft — revoke every session of this user
        await db.execute(
            update(RefreshToken).where(RefreshToken.user_id == token.user_id).values(revoked=True)
        )
        await db.commit()
        raise invalid
    if token.expires_at <= utcnow():
        raise invalid
    user = await db.get(User, token.user_id)
    if user is None:
        raise invalid
    token.revoked = True
    return await issue_tokens(db, user)  # commits both changes


async def revoke_refresh_token(db: AsyncSession, raw_token: str, user_id: int | None = None) -> None:
    stmt = update(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token))
    if user_id is not None:
        stmt = stmt.where(RefreshToken.user_id == user_id)
    await db.execute(stmt.values(revoked=True))
    await db.commit()
