from fastapi import APIRouter, Request, status

from app.core.deps import CurrentUser, DbSession, client_info, current_session_id
from app.schemas.auth import CheckPasswordRequest, PasswordSet
from app.schemas import (
    LogoutRequest,
    PhoneRequest,
    RefreshRequest,
    SendCodeResponse,
    SignInRequest,
    SignInResponse,
    SignUpRequest,
    TokenResponse,
    UserOut,
)
from app.services import auth_service
from app.services.serializers import user_out

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/send-code", response_model=SendCodeResponse)
async def send_code(data: PhoneRequest, db: DbSession) -> SendCodeResponse:
    """Step 1: send a one-time code to the phone number."""
    return await auth_service.send_login_code(db, data.phone)


@router.post("/sign-in", response_model=SignInResponse)
async def sign_in(data: SignInRequest, db: DbSession, request: Request) -> SignInResponse:
    """Step 2: check the code. Logs in, or asks for a name if the number is new."""
    device, ip = client_info(request)
    return await auth_service.sign_in(db, data.phone, data.code, device, ip)


@router.post("/sign-up", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def sign_up(data: SignUpRequest, db: DbSession, request: Request) -> TokenResponse:
    """Step 3 (new numbers only): create the account with a first/last name."""
    device, ip = client_info(request)
    return await auth_service.sign_up(db, data.signup_token, data.first_name, data.last_name, device, ip)


@router.post("/check-password", response_model=TokenResponse)
async def check_password(data: CheckPasswordRequest, db: DbSession) -> TokenResponse:
    """Second step of logging in when two-step verification is on."""
    return await auth_service.check_password(db, data.password_token, data.password)


@router.get("/password")
async def password_status(user: CurrentUser) -> dict:
    return {"enabled": bool(user.password_hash), "hint": user.password_hint or ""}


@router.put("/password", status_code=status.HTTP_204_NO_CONTENT)
async def set_password(data: PasswordSet, db: DbSession, user: CurrentUser) -> None:
    """Turn on, change or (new_password = null) turn off two-step verification."""
    await auth_service.set_password(db, user, data.current_password, data.new_password, data.hint)


@router.post("/refresh", response_model=TokenResponse)
async def refresh(data: RefreshRequest, db: DbSession, request: Request) -> TokenResponse:
    device, ip = client_info(request)
    return await auth_service.rotate_refresh_token(db, data.refresh_token, device, ip)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(data: LogoutRequest, db: DbSession, user: CurrentUser, request: Request) -> None:
    """End the current session (its refresh tokens stop working at once)."""
    await auth_service.revoke_session(db, user.id, current_session_id(request))


@router.get("/me", response_model=UserOut)
async def me(user: CurrentUser) -> UserOut:
    return user_out(user, include_phone=True)
