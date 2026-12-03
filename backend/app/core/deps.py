import re
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import TokenError, decode_access_token
from app.database import get_db
from app.models import RefreshToken, User

bearer_scheme = HTTPBearer(auto_error=False)

DbSession = Annotated[AsyncSession, Depends(get_db)]


async def session_is_active(db: AsyncSession, session_id: str) -> bool:
    res = await db.execute(
        select(RefreshToken.id)
        .where(RefreshToken.session_id == session_id, RefreshToken.revoked.is_(False))
        .limit(1)
    )
    return res.scalar_one_or_none() is not None


async def get_current_user(
    request: Request,
    db: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> User:
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Not authenticated",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise unauthorized
    try:
        user_id, session_id = decode_access_token(credentials.credentials)
    except TokenError as e:
        unauthorized.detail = str(e)
        raise unauthorized from e
    # A terminated session stops working right away, not when its token expires
    if not await session_is_active(db, session_id):
        unauthorized.detail = "Session was terminated"
        raise unauthorized
    user = await db.get(User, user_id)
    if user is None:
        unauthorized.detail = "User not found"
        raise unauthorized
    request.state.session_id = session_id
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def current_session_id(request: Request) -> str:
    return getattr(request.state, "session_id", "")


def describe_device(user_agent: str) -> str:
    """Turn a User-Agent into something like 'Chrome on macOS'."""
    ua = user_agent or ""
    if "Edg/" in ua:
        browser = "Edge"
    elif "OPR/" in ua or "Opera" in ua:
        browser = "Opera"
    elif "Firefox/" in ua:
        browser = "Firefox"
    elif "Chrome/" in ua or "CriOS/" in ua:
        browser = "Chrome"
    elif "Safari/" in ua:
        browser = "Safari"
    elif ua.startswith("python-") or "httpx" in ua or "testclient" in ua:
        browser = "API client"
    else:
        browser = "Browser"
    if "iPhone" in ua or "iPad" in ua:
        os_name = "iOS"
    elif "Android" in ua:
        os_name = "Android"
    elif "Mac OS X" in ua or "Macintosh" in ua:
        os_name = "macOS"
    elif "Windows" in ua:
        os_name = "Windows"
    elif "Linux" in ua:
        os_name = "Linux"
    else:
        os_name = ""
    return f"{browser} on {os_name}" if os_name else browser


def client_info(request: Request) -> tuple[str, str]:
    """(device description, client ip) for session bookkeeping."""
    forwarded = request.headers.get("x-forwarded-for", "")
    ip = forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "")
    ip = re.sub(r"[^0-9a-fA-F:.]", "", ip)[:64]
    return describe_device(request.headers.get("user-agent", ""))[:128], ip
