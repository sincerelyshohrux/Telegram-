from datetime import datetime

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.user import UserBrief

MAX_TEXT_LENGTH = 4096


class ReactionOut(BaseModel):
    emoji: str
    count: int
    user_ids: list[int]


class MessageBrief(BaseModel):
    """Short version of a message used for reply previews."""

    id: int
    sender_id: int | None
    sender_name: str | None
    text: str
    file_type: str | None = None
    file_name: str | None = None
    deleted: bool = False


class PollOptionOut(BaseModel):
    text: str
    votes: int
    chosen: bool = False  # by the viewer
    voters: list[int] | None = None  # user ids (public polls)


class PollOut(BaseModel):
    id: int
    question: str
    options: list[PollOptionOut]
    total_voters: int
    anonymous: bool
    multiple: bool
    quiz: bool
    correct_option: int | None = None  # revealed after voting or when closed
    explanation: str = ""
    closed: bool
    voted: bool = False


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
    sticker_id: int | None = None
    duration: int | None = None
    forward_from_user_id: int | None = None
    forward_from_name: str | None = None
    reactions: list[ReactionOut] = []
    views: int | None = None  # channel posts only
    poll: PollOut | None = None
    topic_id: int | None = None
    thread_root_id: int | None = None
    comments_count: int | None = None  # channel posts with comments enabled
    silent: bool = False
    reply_markup: dict | None = None
    album_id: str | None = None
    expires_at: datetime | None = None
    location: dict | None = None
    contact: dict | None = None
    service: str | None = None
    encrypted: str | None = None
    created_at: datetime
    edited_at: datetime | None
    deleted: bool


class MessagePage(BaseModel):
    items: list[MessageOut]  # oldest -> newest
    has_more: bool
    next_cursor: int | None  # pass as before_id to load older messages


class LocationIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    # Live location: share updates for this many seconds (Telegram offers 15 min, 1 h, 8 h)
    live_period: int | None = Field(default=None, ge=60, le=86400)


class MessageCreate(BaseModel):
    text: str = Field(default="", max_length=MAX_TEXT_LENGTH)
    reply_to_id: int | None = None
    sticker_id: int | None = None
    silent: bool = False
    topic_id: int | None = None
    thread_root_id: int | None = None
    location: LocationIn | None = None
    contact_user_id: int | None = None
    # Secret chats: base64 ciphertext made in the browser
    encrypted: str | None = Field(default=None, max_length=200_000)

    @field_validator("text")
    @classmethod
    def strip_text(cls, v: str) -> str:
        return v.strip("\n\r ")

    @model_validator(mode="after")
    def not_empty(self) -> "MessageCreate":
        if (self.sticker_id is None and self.location is None and self.contact_user_id is None
                and not self.encrypted and not self.text.strip()):
            raise ValueError("Message cannot be empty")
        if self.sticker_id is not None:
            self.text = ""
        return self


class ReactionSet(BaseModel):
    emoji: str | None = Field(default=None, max_length=16)  # null removes your reaction

    @field_validator("emoji")
    @classmethod
    def not_blank(cls, v: str | None) -> str | None:
        if v is not None and not v.strip():
            return None
        return v.strip() if v else v


class ForwardRequest(BaseModel):
    message_ids: list[int] = Field(min_length=1, max_length=100)
    to_chat_id: int


class PinRequest(BaseModel):
    message_id: int | None = None  # null unpins


class MessageUpdate(BaseModel):
    text: str = Field(max_length=MAX_TEXT_LENGTH)

    @field_validator("text")
    @classmethod
    def strip(cls, v: str) -> str:
        return v.strip("\n\r ")
