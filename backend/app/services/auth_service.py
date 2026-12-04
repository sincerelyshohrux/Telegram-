import uuid
from datetime import datetime, timedelta

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.security import (
    TokenError,
    create_access_token,
    create_password_token,
    create_signup_token,
    decode_password_token,
    decode_signup_token,
    generate_login_code,
    generate_refresh_token,
    hash_login_code,
    hash_password,
    hash_token,
    login_code_matches,
    refresh_token_expiry,
    verify_password,
)
from app.database import utcnow
from app.models import LoginCode, RefreshToken, User
from app.schemas import SendCodeResponse, SignInResponse, TokenResponse
from app.services.serializers import user_out
from app.services.sms import get_sms_provider
from app.websocket.manager import manager


async def issue_tokens(
    db: AsyncSession,
    user: User,
    *,
    device: str = "",
    ip: str = "",
    session_id: str | None = None,
    session_started_at: datetime | None = None,
) -> TokenResponse:
    """Create a refresh token (new session unless session_id is given) and an access token."""
    raw = generate_refresh_token()
    sid = session_id or str(uuid.uuid4())
    db.add(
        RefreshToken(
            user_id=user.id,
            token_hash=hash_token(raw),
            session_id=sid,
            device=device,
            ip=ip,
            expires_at=refresh_token_expiry(),
            session_started_at=session_started_at or utcnow(),
        )
    )
    await db.commit()
    return TokenResponse(
        access_token=create_access_token(user.id, sid),
        refresh_token=raw,
        user=user_out(user, include_phone=True),
    )


async def get_user_by_phone(db: AsyncSession, phone: str) -> User | None:
    res = await db.execute(select(User).where(User.phone == phone))
    return res.scalar_one_or_none()


async def send_login_code(db: AsyncSession, phone: str) -> SendCodeResponse:
    now = utcnow()

    last = (
        await db.execute(
            select(LoginCode).where(LoginCode.phone == phone).order_by(LoginCode.id.desc()).limit(1)
        )
    ).scalar_one_or_none()
    if last is not None:
        wait = settings.LOGIN_CODE_RESEND_SECONDS - int((now - last.created_at).total_seconds())
        if wait > 0:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Please wait {wait} seconds before requesting a new code",
            )
    sent_last_hour = (
        await db.execute(
            select(func.count(LoginCode.id)).where(
                LoginCode.phone == phone, LoginCode.created_at > now - timedelta(hours=1)
            )
        )
    ).scalar_one()
    if sent_last_hour >= settings.LOGIN_CODES_PER_HOUR:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many codes requested for this number. Try again in an hour",
        )

    # Only the newest code is valid
    await db.execute(
        update(LoginCode).where(LoginCode.phone == phone, LoginCode.consumed.is_(False)).values(consumed=True)
    )
    code = generate_login_code()
    db.add(
        LoginCode(
            phone=phone,
            code_hash=hash_login_code(phone, code),
            expires_at=now + timedelta(seconds=settings.LOGIN_CODE_TTL_SECONDS),
        )
    )
    await db.commit()

    user = await get_user_by_phone(db, phone)
    text = f"Chatgram code: {code}. Do not give this code to anyone."
    await get_sms_provider().send(phone, text)

    # Like Telegram: show the code in the user's other logged-in sessions
    sent_to_app = False
    if user is not None and manager.is_online(user.id):
        await manager.send_to_user(user.id, "login_code", {"code": code, "phone": phone})
        sent_to_app = True

    return SendCodeResponse(
        phone=phone,
        is_registered=user is not None,
        code_length=settings.LOGIN_CODE_LENGTH,
        expires_in=settings.LOGIN_CODE_TTL_SECONDS,
        resend_in=settings.LOGIN_CODE_RESEND_SECONDS,
        sent_to_app=sent_to_app,
        dev_code=code if settings.DEV_SHOW_CODE else None,
    )


async def verify_login_code(db: AsyncSession, phone: str, code: str) -> None:
    res = await db.execute(
        select(LoginCode)
        .where(LoginCode.phone == phone, LoginCode.consumed.is_(False))
        .order_by(LoginCode.id.desc())
        .limit(1)
    )
    entry = res.scalar_one_or_none()
    if entry is None or entry.expires_at <= utcnow():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="The code has expired. Request a new one"
        )
    if entry.attempts >= settings.LOGIN_CODE_MAX_ATTEMPTS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many wrong attempts. Request a new code",
        )
    if not login_code_matches(phone, code, entry.code_hash):
        entry.attempts += 1
        await db.commit()
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid code")
    entry.consumed = True
    await db.commit()


async def sign_in(db: AsyncSession, phone: str, code: str, device: str = "", ip: str = "") -> SignInResponse:
    await verify_login_code(db, phone, code)
    user = await get_user_by_phone(db, phone)
    if user is None:
        return SignInResponse(status="signup_required", signup_token=create_signup_token(phone))
    if user.password_hash:
        return password_step(user, device, ip)
    return SignInResponse(status="ok", auth=await issue_tokens(db, user, device=device, ip=ip))


def password_step(user: User, device: str, ip: str) -> SignInResponse:
    return SignInResponse(
        status="password_required",
        password_token=create_password_token(user.id, device, ip),
        password_hint=user.password_hint or None,
    )


# user id -> recent failed password attempts (timestamps); in memory like the rest of the realtime state
_password_failures: dict[int, list[float]] = {}
MAX_PASSWORD_ATTEMPTS = 5
PASSWORD_WINDOW_SECONDS = 600


def _check_password_rate(user_id: int) -> None:
    import time

    now = time.time()
    recent = [t for t in _password_failures.get(user_id, []) if now - t < PASSWORD_WINDOW_SECONDS]
    _password_failures[user_id] = recent
    if len(recent) >= MAX_PASSWORD_ATTEMPTS:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="Too many attempts. Try again in a few minutes")


def _password_failed(user_id: int) -> None:
    import time

    _password_failures.setdefault(user_id, []).append(time.time())


async def check_password(db: AsyncSession, password_token: str, password: str) -> TokenResponse:
    try:
        user_id, device, ip = decode_password_token(password_token)
    except TokenError as e:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Verification expired. Please log in again") from e
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Please log in again")
    _check_password_rate(user_id)
    if user.password_hash and not verify_password(password, user.password_hash):
        _password_failed(user_id)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid password")
    _password_failures.pop(user_id, None)
    return await issue_tokens(db, user, device=device, ip=ip)


async def set_password(db: AsyncSession, user: User, current: str | None, new: str | None, hint: str) -> None:
    if user.password_hash:
        _check_password_rate(user.id)
        if not current or not verify_password(current, user.password_hash):
            _password_failed(user.id)
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Current password is wrong")
    if new is None:
        user.password_hash = None
        user.password_hint = ""
    else:
        if hint and hint.strip().lower() == new.strip().lower():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="The hint must not be the password")
        user.password_hash = hash_password(new)
        user.password_hint = hint.strip()
    await db.commit()


async def sign_up(
    db: AsyncSession, signup_token: str, first_name: str, last_name: str, device: str = "", ip: str = ""
) -> TokenResponse:
    try:
        phone = decode_signup_token(signup_token)
    except TokenError as e:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Verification expired. Please enter your phone number again",
        ) from e
    if await get_user_by_phone(db, phone) is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This number is already registered")
    user = User(phone=phone, bio="")
    user.set_name(first_name, last_name)
    db.add(user)
    try:
        await db.commit()
    except IntegrityError as e:
        await db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This number is already registered") from e
    await db.refresh(user)
    return await issue_tokens(db, user, device=device, ip=ip)


async def rotate_refresh_token(db: AsyncSession, raw_token: str, device: str = "", ip: str = "") -> TokenResponse:
    res = await db.execute(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)))
    token = res.scalar_one_or_none()
    invalid = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired, please log in again"
    )
    if token is None:
        raise invalid
    if token.revoked:
        # An old token of this login was used again (possible theft, or a terminated
        # device retrying): end that whole session, but leave the user's other devices alone
        await revoke_session(db, token.user_id, token.session_id)
        raise invalid
    if token.expires_at <= utcnow():
        raise invalid
    user = await db.get(User, token.user_id)
    if user is None:
        raise invalid
    token.revoked = True
    return await issue_tokens(  # commits both changes
        db,
        user,
        device=device or token.device,
        ip=ip or token.ip,
        session_id=token.session_id,
        session_started_at=token.session_started_at,
    )


async def revoke_session(db: AsyncSession, user_id: int, session_id: str) -> bool:
    """Revoke every token of a session. Returns False if nothing was active."""
    res = await db.execute(
        update(RefreshToken)
        .where(
            RefreshToken.user_id == user_id,
            RefreshToken.session_id == session_id,
            RefreshToken.revoked.is_(False),
        )
        .values(revoked=True)
    )
    # This device's secret-chat keys die with the session (its secret chats close)
    from app.models import Chat, SecretKey

    key_ids = select(SecretKey.id).where(SecretKey.user_id == user_id, SecretKey.session_id == session_id)
    closed = (await db.execute(
        select(Chat.id).where(
            Chat.type == "secret",
            (Chat.secret_initiator_key_id.in_(key_ids)) | (Chat.secret_peer_key_id.in_(key_ids)),
        )
    )).scalars().all()
    if closed:
        await db.execute(update(Chat).where(Chat.id.in_(closed)).values(secret_state="closed"))
    await db.execute(delete(SecretKey).where(SecretKey.user_id == user_id, SecretKey.session_id == session_id))
    await db.commit()
    if closed:
        from app.services import chat_service

        for cid in closed:
            await chat_service.broadcast_chat(db, cid, "chat_updated")
    await manager.close_session(user_id, session_id)
    return (res.rowcount or 0) > 0
