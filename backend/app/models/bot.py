"""Bots: accounts driven by a program through the HTTP Bot API (/api/bot<token>/<method>)."""

from datetime import datetime
from typing import ClassVar

from sqlalchemy import ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base, UTCDateTime, utcnow
from app.models.user import User


class Bot(Base):
    __tablename__ = "bots"

    # The bot's own user account (users.is_bot = true)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    # The person who created it with BotFather (None for built-in bots)
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    # sha256 of the secret half of the token "<user_id>:<secret>"
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    # JSON list of {"command", "description"}
    commands: Mapped[str] = mapped_column(Text, nullable=False, default="[]", server_default="[]")
    webhook_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    webhook_secret: Mapped[str | None] = mapped_column(String(256), nullable=True)
    webhook_error: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)

    user: Mapped[User] = relationship(foreign_keys=[user_id])


class BotUpdate(Base):
    """Pending updates for bots using getUpdates (long polling)."""

    __tablename__ = "bot_updates"
    # update_id must never go back, even after the queue empties (SQLite would reuse ids)
    __table_args__: ClassVar[dict] = {"sqlite_autoincrement": True}

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    bot_id: Mapped[int] = mapped_column(ForeignKey("bots.user_id", ondelete="CASCADE"), nullable=False, index=True)
    payload: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
