from typing import Literal

import phonenumbers
from pydantic import BaseModel, Field, field_validator

from app.schemas.user import UserOut, clean_name


def normalize_phone(value: str) -> str:
    """Validate a phone number and return it in E.164 form (+998901234567)."""
    raw = value.strip()
    if not raw.startswith("+"):
        raw = "+" + raw.lstrip("0")
    try:
        number = phonenumbers.parse(raw, None)
    except phonenumbers.NumberParseException as e:
        raise ValueError("Enter a valid phone number with country code") from e
    if not phonenumbers.is_valid_number(number):
        raise ValueError("This phone number is not valid")
    return phonenumbers.format_number(number, phonenumbers.PhoneNumberFormat.E164)


class PhoneRequest(BaseModel):
    phone: str = Field(min_length=5, max_length=24)

    @field_validator("phone")
    @classmethod
    def valid_phone(cls, v: str) -> str:
        return normalize_phone(v)


class SendCodeResponse(BaseModel):
    phone: str
    is_registered: bool
    code_length: int
    expires_in: int
    resend_in: int
    sent_to_app: bool  # also delivered to the user's other logged-in devices
    dev_code: str | None = None  # only when DEV_SHOW_CODE=true


class SignInRequest(PhoneRequest):
    code: str = Field(min_length=3, max_length=8)

    @field_validator("code")
    @classmethod
    def digits(cls, v: str) -> str:
        v = v.strip().replace(" ", "")
        if not v.isdigit():
            raise ValueError("The code must contain only digits")
        return v


class SignUpRequest(BaseModel):
    signup_token: str = Field(min_length=10)
    first_name: str = Field(min_length=1, max_length=64)
    last_name: str = Field(default="", max_length=64)

    @field_validator("first_name")
    @classmethod
    def first(cls, v: str) -> str:
        v = clean_name(v)
        if not v:
            raise ValueError("First name is required")
        return v

    @field_validator("last_name")
    @classmethod
    def last(cls, v: str) -> str:
        return clean_name(v)


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    user: UserOut


class SignInResponse(BaseModel):
    """Either the user is logged in, or (new phone) they must enter their name."""

    status: Literal["ok", "signup_required", "password_required"]
    auth: TokenResponse | None = None
    signup_token: str | None = None
    password_token: str | None = None  # two-step verification: send it with the password
    password_hint: str | None = None


class CheckPasswordRequest(BaseModel):
    password_token: str = Field(min_length=10)
    password: str = Field(min_length=1, max_length=256)


class PasswordSet(BaseModel):
    current_password: str | None = Field(default=None, max_length=256)
    new_password: str | None = Field(default=None, min_length=4, max_length=256)  # null = turn off
    hint: str = Field(default="", max_length=64)


class RefreshRequest(BaseModel):
    refresh_token: str = Field(min_length=10)


class LogoutRequest(BaseModel):
    refresh_token: str | None = None
