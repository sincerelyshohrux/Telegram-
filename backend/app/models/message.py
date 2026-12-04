from datetime import datetime
from enum import StrEnum

from sqlalchemy import Boolean, ForeignKey, Index, Integer, String, Text, UniqueConstraint, false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base, UTCDateTime, utcnow
from app.models.user import User


class FileType(StrEnum):
    IMAGE = "image"
    VIDEO = "video"
    AUDIO = "audio"
    VOICE = "voice"
    FILE = "file"
    STICKER = "sticker"
    VIDEO_NOTE = "video_note"  # round video message
    GIF = "gif"  # silent looping animation (mp4)


class Message(Base):
    __tablename__ = "messages"
    __table_args__ = (
        Index("ix_messages_chat_id_created_at", "chat_id", "created_at"),
        Index("ix_messages_chat_id_id", "chat_id", "id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    chat_id: Mapped[int] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), nullable=False)
    sender_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    text: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    reply_to_id: Mapped[int | None] = mapped_column(
        ForeignKey("messages.id", ondelete="SET NULL"), nullable=True
    )
    file_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    file_type: Mapped[str | None] = mapped_column(String(16), nullable=True)
    file_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    file_size: Mapped[int | None] = mapped_column(Integer, nullable=True)
    file_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Sticker messages keep a copy of the url/emoji so they survive the set being deleted
    sticker_id: Mapped[int | None] = mapped_column(ForeignKey("stickers.id", ondelete="SET NULL"), nullable=True)
    # Voice messages: length in seconds
    duration: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Forwarded messages remember who wrote the original (name kept if the account is deleted)
    forward_from_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    forward_from_name: Mapped[str | None] = mapped_column(String(129), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    edited_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    # Forum groups: the topic (None = General)
    topic_id: Mapped[int | None] = mapped_column(ForeignKey("forum_topics.id", ondelete="CASCADE"), nullable=True, index=True)
    # Channel comments: the post this message comments on (kept out of the main history)
    thread_root_id: Mapped[int | None] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), nullable=True, index=True)
    # Sent without sound/notification
    silent: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())

    # Bot messages: inline keyboard as JSON {"inline_keyboard": [[{text, callback_data|url}]]}
    reply_markup: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Photos/videos sent together share an album id and are shown as one grid
    album_id: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    # Auto-delete timer: the message disappears at this time
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True, index=True)
    # JSON {"lat", "lng", "live_until"?, "heading"?} for shared locations
    location: Mapped[str | None] = mapped_column(Text, nullable=True)
    # JSON {"user_id", "name", "username"} for a shared contact
    contact: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Secret chats: the encrypted payload (base64 of iv + AES-GCM ciphertext); the server can't read it
    encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Service messages ("X set messages to auto-delete in 1 day"): a short code like "ttl:86400"
    service: Mapped[str | None] = mapped_column(String(64), nullable=True)

    sender: Mapped[User | None] = relationship(foreign_keys=[sender_id])
    reply_to: Mapped["Message | None"] = relationship(remote_side=[id], foreign_keys=[reply_to_id])
    reactions: Mapped[list["MessageReaction"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="MessageReaction.id"
    )


class MessageReaction(Base):
    """One reaction per user per message (like Telegram without Premium)."""

    __tablename__ = "message_reactions"
    __table_args__ = (UniqueConstraint("message_id", "user_id", name="uq_message_reactions_message_user"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), index=True, nullable=False)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    emoji: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
