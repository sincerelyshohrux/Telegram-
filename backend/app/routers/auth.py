from fastapi import APIRouter, status

from app.core.deps import CurrentUser, DbSession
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
async def sign_in(data: SignInRequest, db: DbSession) -> SignInResponse:
    """Step 2: check the code. Logs in, or asks for a name if the number is new."""
    return await auth_service.sign_in(db, data.phone, data.code)


@router.post("/sign-up", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def sign_up(data: SignUpRequest, db: DbSession) -> TokenResponse:
    """Step 3 (new numbers only): create the account with a first/last name."""
    return await auth_service.sign_up(db, data.signup_token, data.first_name, data.last_name)


@router.post("/refresh", response_model=TokenResponse)
async def refresh(data: RefreshRequest, db: DbSession) -> TokenResponse:
    return await auth_service.rotate_refresh_token(db, data.refresh_token)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(data: LogoutRequest, db: DbSession, user: CurrentUser) -> None:
    if data.refresh_token:
        await auth_service.revoke_refresh_token(db, data.refresh_token, user_id=user.id)


@router.get("/me", response_model=UserOut)
async def me(user: CurrentUser) -> UserOut:
    return user_out(user, include_phone=True)
