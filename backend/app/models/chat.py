from datetime import datetime
from enum import StrEnum

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    false,
    true,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base, UTCDateTime, utcnow
from app.models.user import User


class ChatType(StrEnum):
    PRIVATE = "private"
    GROUP = "group"
    CHANNEL = "channel"
    SECRET = "secret"  # end-to-end encrypted chat between one device of each person


class MemberRole(StrEnum):
    MEMBER = "member"
    ADMIN = "admin"


class Chat(Base):
    __tablename__ = "chats"
    __table_args__ = (
        CheckConstraint("type IN ('private', 'group', 'channel', 'secret')", name="ck_chats_type"),
        UniqueConstraint("username", name="uq_chats_username"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    type: Mapped[str] = mapped_column(String(16), nullable=False)
    title: Mapped[str | None] = mapped_column(String(128), nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    description: Mapped[str] = mapped_column(String(255), nullable=False, default="", server_default="")
    # Public link for channels: t.me/<username>
    username: Mapped[str | None] = mapped_column(String(32), nullable=True)
    # Groups: split into topics (forum). Channels: subscribers can comment on posts.
    forum: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    comments: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default=true())
    # Channels: show who wrote each post
    signatures: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    # Allowed reactions as a JSON list; NULL = all, "[]" = none
    reactions: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Channels: a group linked for discussion (the "discuss" button)
    discussion_chat_id: Mapped[int | None] = mapped_column(
        ForeignKey("chats.id", ondelete="SET NULL", name="fk_chats_discussion_chat_id_chats"), nullable=True
    )
    # Accent colour index (like a profile name colour)
    color: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # Secret chats: "pending" until the other person accepts on a device, then "active"
    secret_state: Mapped[str | None] = mapped_column(String(16), nullable=True)
    secret_initiator_key_id: Mapped[int | None] = mapped_column(
        ForeignKey("secret_keys.id", ondelete="SET NULL", name="fk_chats_secret_initiator_key_id_secret_keys"), nullable=True
    )
    secret_peer_key_id: Mapped[int | None] = mapped_column(
        ForeignKey("secret_keys.id", ondelete="SET NULL", name="fk_chats_secret_peer_key_id_secret_keys"), nullable=True
    )
    # Auto-delete timer for new messages, in seconds (NULL = off)
    ttl_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # For private chats: "<min_user_id>:<max_user_id>" — guarantees one chat per pair
    private_key: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    created_by_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    pinned_message_id: Mapped[int | None] = mapped_column(
        ForeignKey("messages.id", ondelete="SET NULL", use_alter=True, name="fk_chats_pinned_message_id"),
        nullable=True,
    )

    members: Mapped[list["ChatMember"]] = relationship(
        back_populates="chat", cascade="all, delete-orphan", passive_deletes=True
    )


class ChatMember(Base):
    __tablename__ = "chat_members"
    __table_args__ = (
        UniqueConstraint("chat_id", "user_id", name="uq_chat_members_chat_user"),
        CheckConstraint("role IN ('member', 'admin')", name="ck_chat_members_role"),
        Index("ix_chat_members_user_id", "user_id"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    chat_id: Mapped[int] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), nullable=False)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False, default=MemberRole.MEMBER.value)
    last_read_message_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    archived: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    # Notifications off until this moment (far future = forever)
    muted_until: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    # Admins: JSON list of rights (NULL = all rights), and a custom title like "Editor"
    admin_rights: Mapped[str | None] = mapped_column(Text, nullable=True)
    admin_title: Mapped[str | None] = mapped_column(String(16), nullable=True)
    # Unsent text, synced between the user's devices
    draft_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    draft_updated_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    joined_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)

    chat: Mapped[Chat] = relationship(back_populates="members")
    user: Mapped[User] = relationship()


class SecretKey(Base):
    """A device's public key for secret chats (the private key never leaves the browser)."""

    __tablename__ = "secret_keys"
    __table_args__ = (UniqueConstraint("user_id", "public_key", name="uq_secret_keys_user_key"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    session_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    # base64 of the uncompressed P-256 point (65 bytes)
    public_key: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)


class ChatBan(Base):
    """Users removed from a group or channel ("Removed users"): they can't come back by link."""

    __tablename__ = "chat_bans"
    __table_args__ = (UniqueConstraint("chat_id", "user_id", name="uq_chat_bans_chat_user"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    chat_id: Mapped[int] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    banned_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)

    user: Mapped[User] = relationship(foreign_keys=[user_id])


class ChatReport(Base):
    """A user's report about a chat or some of its messages."""

    __tablename__ = "chat_reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    chat_id: Mapped[int] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), nullable=False, index=True)
    reporter_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    reason: Mapped[str] = mapped_column(String(32), nullable=False)
    comment: Mapped[str] = mapped_column(String(512), nullable=False, default="", server_default="")
    message_ids: Mapped[str] = mapped_column(Text, nullable=False, default="[]", server_default="[]")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)


class ForumTopic(Base):
    """A topic inside a forum group. Messages without a topic belong to "General"."""

    __tablename__ = "forum_topics"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    chat_id: Mapped[int] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(128), nullable=False)
    icon: Mapped[str] = mapped_column(String(16), nullable=False, default="", server_default="")
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    closed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
