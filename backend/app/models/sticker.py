from datetime import datetime

from sqlalchemy import Boolean, ForeignKey, Integer, String, UniqueConstraint, false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base, UTCDateTime, utcnow


class StickerSet(Base):
    __tablename__ = "sticker_sets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    title: Mapped[str] = mapped_column(String(64), nullable=False)
    # null owner = built-in set shipped with Chatgram
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)

    stickers: Mapped[list["Sticker"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="Sticker.position", lazy="selectin"
    )


class Sticker(Base):
    __tablename__ = "stickers"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    set_id: Mapped[int] = mapped_column(ForeignKey("sticker_sets.id", ondelete="CASCADE"), index=True, nullable=False)
    url: Mapped[str] = mapped_column(String(512), nullable=False)
    file_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    emoji: Mapped[str] = mapped_column(String(16), nullable=False, default="🙂")
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class UserStickerSet(Base):
    """Sticker sets a user has added to their panel."""

    __tablename__ = "user_sticker_sets"
    __table_args__ = (UniqueConstraint("user_id", "set_id", name="uq_user_sticker_sets"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    set_id: Mapped[int] = mapped_column(ForeignKey("sticker_sets.id", ondelete="CASCADE"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
