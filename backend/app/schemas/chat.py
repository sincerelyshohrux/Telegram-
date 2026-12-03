from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.message import MessageBrief, MessageOut
from app.schemas.user import UserOut


class ChatMemberOut(BaseModel):
    user: UserOut
    role: Literal["member", "admin"]
    joined_at: datetime


class ChatOut(BaseModel):
    id: int
    type: Literal["private", "group"]
    title: str  # group title, or the other person's display name for private chats
    avatar_url: str | None
    created_at: datetime
    created_by_id: int | None
    peer: UserOut | None  # the other user in a private chat
    members: list[ChatMemberOut]
    my_role: Literal["member", "admin"]
    last_message: MessageOut | None
    unread_count: int
    last_read_message_id: int | None  # my own read position
    others_read_up_to: int | None  # highest message id read by another member
    pinned_message: MessageBrief | None = None
    is_saved: bool = False  # "Saved Messages": a chat with yourself


class PrivateChatCreate(BaseModel):
    user_id: int


class GroupCreate(BaseModel):
    title: str = Field(min_length=1, max_length=128)
    member_ids: list[int] = Field(default_factory=list, max_length=200)

    @field_validator("title")
    @classmethod
    def strip_title(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Group name cannot be empty")
        return v


class ChatUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=128)

    @field_validator("title")
    @classmethod
    def strip_title(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Group name cannot be empty")
        return v


class MembersAdd(BaseModel):
    user_ids: list[int] = Field(min_length=1, max_length=200)


class MemberRoleUpdate(BaseModel):
    role: Literal["member", "admin"]


class ReadRequest(BaseModel):
    message_id: int
