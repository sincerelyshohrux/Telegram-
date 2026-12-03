import re
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

# Same rules as Telegram: 5-32 chars, letters/digits/underscore, starts with a letter
USERNAME_RE = re.compile(r"^[a-z][a-z0-9_]{4,31}$")


def clean_name(value: str) -> str:
    return " ".join(value.split())


def normalize_username(value: str) -> str:
    """Return a lowercase username or raise ValueError with a readable message."""
    v = value.strip().lstrip("@").lower()
    if len(v) < 5:
        raise ValueError("Username must be at least 5 characters")
    if len(v) > 32:
        raise ValueError("Username must be at most 32 characters")
    if not v[0].isalpha():
        raise ValueError("Username must start with a letter")
    if not USERNAME_RE.match(v):
        raise ValueError("Username can only contain a-z, 0-9 and underscores")
    if v.endswith("_") or "__" in v:
        raise ValueError("Username can't end with _ or contain __")
    return v


class UserBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str | None = None
    display_name: str
    avatar_url: str | None = None
    name_color: int | None = None
    is_bot: bool = False


PrivacyValue = Literal["everybody", "nobody"]


class PrivacySettings(BaseModel):
    last_seen: PrivacyValue = "everybody"
    phone: PrivacyValue = "nobody"


class UserOut(UserBrief):
    first_name: str
    last_name: str = ""
    bio: str = ""
    last_seen_at: datetime | None = None
    is_online: bool = False
    phone: str | None = None  # yourself, or when the owner shares it with everybody
    privacy: PrivacySettings | None = None  # only for yourself
    birthday: date | None = None


class UserUpdate(BaseModel):
    first_name: str | None = Field(default=None, max_length=64)
    last_name: str | None = Field(default=None, max_length=64)
    bio: str | None = Field(default=None, max_length=70)
    # "" removes the username
    username: str | None = Field(default=None, max_length=33)
    # Send null to clear (only fields present in the request are changed)
    birthday: date | None = None
    name_color: int | None = Field(default=None, ge=0, le=6)

    @field_validator("birthday")
    @classmethod
    def sane_birthday(cls, v: date | None) -> date | None:
        if v is not None and (v.year < 1900 or v > date.today()):
            raise ValueError("Enter a real birthday")
        return v

    @field_validator("first_name")
    @classmethod
    def first(cls, v: str | None) -> str | None:
        if v is None:
            return v
        v = clean_name(v)
        if not v:
            raise ValueError("First name can't be empty")
        return v

    @field_validator("last_name")
    @classmethod
    def last(cls, v: str | None) -> str | None:
        return clean_name(v) if v is not None else v

    @field_validator("bio")
    @classmethod
    def strip_bio(cls, v: str | None) -> str | None:
        return v.strip() if v is not None else v

    @field_validator("username")
    @classmethod
    def username_rules(cls, v: str | None) -> str | None:
        if v is None:
            return None
        if not v.strip().lstrip("@"):
            return ""
        return normalize_username(v)


class PrivacyUpdate(BaseModel):
    last_seen: PrivacyValue | None = None
    phone: PrivacyValue | None = None


class UsernameCheck(BaseModel):
    username: str
    available: bool
    message: str
