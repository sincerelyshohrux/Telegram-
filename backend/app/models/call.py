from datetime import datetime

from sqlalchemy import Boolean, ForeignKey, Index, Integer, String, false
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base, UTCDateTime, utcnow


class Call(Base):
    """A 1-to-1 voice/video call (history; live state is kept in memory)."""

    __tablename__ = "calls"
    __table_args__ = (
        Index("ix_calls_caller_id_started_at", "caller_id", "started_at"),
        Index("ix_calls_callee_id_started_at", "callee_id", "started_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    chat_id: Mapped[int | None] = mapped_column(ForeignKey("chats.id", ondelete="SET NULL"), nullable=True)
    caller_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    callee_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    is_video: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    # ringing -> active -> ended | missed | declined | busy | failed
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="ringing")
    started_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    answered_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
