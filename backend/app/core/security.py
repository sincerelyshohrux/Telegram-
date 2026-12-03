import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone

import jwt

from app.config import settings


class TokenError(Exception):
    pass


def _encode(payload: dict, lifetime: timedelta) -> str:
    now = datetime.now(timezone.utc)
    payload = {**payload, "iat": now, "exp": now + lifetime}
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def _decode(token: str, expected_type: str) -> dict:
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    except jwt.ExpiredSignatureError as e:
        raise TokenError("Token expired") from e
    except jwt.PyJWTError as e:
        raise TokenError("Invalid token") from e
    if payload.get("type") != expected_type or "sub" not in payload:
        raise TokenError("Invalid token")
    return payload


def create_access_token(user_id: int, session_id: str) -> str:
    return _encode(
        {"sub": str(user_id), "sid": session_id, "type": "access"},
        timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES),
    )


def decode_access_token(token: str) -> tuple[int, str]:
    """Return (user_id, session_id) from a valid access token or raise TokenError."""
    payload = _decode(token, "access")
    try:
        return int(payload["sub"]), str(payload["sid"])
    except (KeyError, TypeError, ValueError) as e:
        raise TokenError("Invalid token") from e


def create_signup_token(phone: str) -> str:
    """Proof that `phone` was verified by a code; used to finish registration."""
    return _encode(
        {"sub": phone, "type": "signup"},
        timedelta(minutes=settings.SIGNUP_TOKEN_EXPIRE_MINUTES),
    )


def decode_signup_token(token: str) -> str:
    return str(_decode(token, "signup")["sub"])


def generate_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def refresh_token_expiry() -> datetime:
    return datetime.now(timezone.utc) + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)


def generate_login_code() -> str:
    return "".join(secrets.choice("0123456789") for _ in range(settings.LOGIN_CODE_LENGTH))


def hash_login_code(phone: str, code: str) -> str:
    return hmac.new(
        settings.SECRET_KEY.encode(), f"{phone}:{code}".encode(), hashlib.sha256
    ).hexdigest()


def login_code_matches(phone: str, code: str, code_hash: str) -> bool:
    return hmac.compare_digest(hash_login_code(phone, code), code_hash)
