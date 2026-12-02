from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from app.schemas.user import UserBrief

MAX_TEXT_LENGTH = 4096


class MessageBrief(BaseModel):
    """Short version of a message used for reply previews."""

    id: int
    sender_id: int | None
    sender_name: str | None
    text: str
    file_type: str | None = None
    file_name: str | None = None
    deleted: bool = False


class MessageOut(BaseModel):
    id: int
    chat_id: int
    sender_id: int | None
    sender: UserBrief | None
    text: str
    reply_to_id: int | None
    reply_to: MessageBrief | None
    file_url: str | None
    file_type: str | None
    file_name: str | None
    file_size: int | None
    created_at: datetime
    edited_at: datetime | None
    deleted: bool


class MessagePage(BaseModel):
    items: list[MessageOut]  # oldest -> newest
    has_more: bool
    next_cursor: int | None  # pass as before_id to load older messages


class MessageCreate(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT_LENGTH)
    reply_to_id: int | None = None

    @field_validator("text")
    @classmethod
    def not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Message cannot be empty")
        return v.strip("\n\r ")


class MessageUpdate(BaseModel):
    text: str = Field(max_length=MAX_TEXT_LENGTH)

    @field_validator("text")
    @classmethod
    def strip(cls, v: str) -> str:
        return v.strip("\n\r ")
