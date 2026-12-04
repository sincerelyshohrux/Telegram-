from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.message import MessageBrief, MessageOut
from app.schemas.user import UserOut, normalize_username


class ChatMemberOut(BaseModel):
    user: UserOut
    role: Literal["member", "admin"]
    joined_at: datetime
    is_owner: bool = False
    rights: list[str] = []  # admins only
    title: str | None = None  # admin's custom title


class ChatOut(BaseModel):
    id: int
    type: Literal["private", "group", "channel", "secret"]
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
    archived: bool = False
    forum: bool = False  # groups split into topics
    comments: bool = True  # channels: subscribers can comment
    muted_until: datetime | None = None
    blocked: bool = False  # private chats: you blocked the other person
    description: str = ""
    username: str | None = None  # public channel link
    members_count: int = 0
    is_owner: bool = False
    my_rights: list[str] = []
    signatures: bool = False  # channels: posts show their author
    allowed_reactions: list[str] | None = None  # None = all
    discussion_chat_id: int | None = None
    discussion_title: str | None = None
    color: int | None = None
    ttl_seconds: int | None = None  # auto-delete timer
    draft: dict | None = None  # {"text", "updated_at"} synced between my devices
    # Secret chats: {"state", "is_initiator", "my_key_id", "peer_key_id", "peer_public_key"}
    secret: dict | None = None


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


class ChannelCreate(BaseModel):
    title: str = Field(min_length=1, max_length=128)
    description: str = Field(default="", max_length=255)
    username: str | None = Field(default=None, max_length=33)  # public link; None = private channel
    member_ids: list[int] = Field(default_factory=list, max_length=200)

    @field_validator("title")
    @classmethod
    def strip_title(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Channel name cannot be empty")
        return v

    @field_validator("username")
    @classmethod
    def username_rules(cls, v: str | None) -> str | None:
        if v is None or not v.strip():
            return None
        return normalize_username(v)


class PublicChatOut(BaseModel):
    """Preview of a public channel (for people who haven't joined)."""

    id: int
    type: str
    title: str
    avatar_url: str | None
    description: str
    username: str | None
    members_count: int
    joined: bool


class ChatUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=128)
    description: str | None = Field(default=None, max_length=255)
    username: str | None = Field(default=None, max_length=33)  # "" removes the public link
    forum: bool | None = None
    comments: bool | None = None
    signatures: bool | None = None
    # "all", "none" or "some" (then `reactions` lists the allowed ones)
    reactions_mode: Literal["all", "some", "none"] | None = None
    reactions: list[str] = Field(default_factory=list, max_length=50)
    discussion_chat_id: int | None = None  # 0 unlinks
    color: int | None = Field(default=None, ge=-1, le=6)  # -1 resets

    @field_validator("title")
    @classmethod
    def strip_title(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip()
        if not v:
            raise ValueError("Group name cannot be empty")
        return v

    @field_validator("username")
    @classmethod
    def username_rules(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return normalize_username(v) if v.strip() else ""


class MembersAdd(BaseModel):
    user_ids: list[int] = Field(min_length=1, max_length=200)


class MemberRoleUpdate(BaseModel):
    role: Literal["member", "admin"]
    rights: list[str] | None = None  # admins: None = the usual set
    title: str | None = Field(default=None, max_length=16)


class ReportIn(BaseModel):
    reason: Literal["spam", "violence", "child_abuse", "illegal_drugs", "personal_details", "pornography",
                    "copyright", "fake", "other"]
    comment: str = Field(default="", max_length=512)
    message_ids: list[int] = Field(default_factory=list, max_length=100)


class MuteRequest(BaseModel):
    # seconds to mute for; 0 = forever, null = unmute
    seconds: int | None = Field(default=None, ge=0, le=366 * 86400)


class ArchiveRequest(BaseModel):
    archived: bool


class ReadRequest(BaseModel):
    message_id: int
