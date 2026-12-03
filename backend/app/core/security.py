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


# ---- two-step verification -------------------------------------------------

PBKDF2_ITERATIONS = 390_000


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode(), PBKDF2_ITERATIONS).hex()
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt}${digest}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iters, salt, digest = stored.split("$")
    except ValueError:
        return False
    if algo != "pbkdf2_sha256":
        return False
    calc = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode(), int(iters)).hex()
    return hmac.compare_digest(calc, digest)


def create_password_token(user_id: int, device: str, ip: str) -> str:
    """Proof that the login code was right; the cloud password is still needed."""
    return _encode({"sub": str(user_id), "type": "2fa", "dev": device[:120], "ip": ip[:64]}, timedelta(minutes=10))


def decode_password_token(token: str) -> tuple[int, str, str]:
    data = _decode(token, "2fa")
    return int(data["sub"]), str(data.get("dev", "")), str(data.get("ip", ""))
