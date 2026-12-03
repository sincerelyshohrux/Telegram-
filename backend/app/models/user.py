from datetime import datetime

from datetime import date

from sqlalchemy import Boolean, Date, Integer, String, Text, false
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base, UTCDateTime, utcnow


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # E.164 format, e.g. +998901234567 — the login identity, like in Telegram
    phone: Mapped[str] = mapped_column(String(20), unique=True, index=True, nullable=False)
    # Optional public username, set later in profile settings
    username: Mapped[str | None] = mapped_column(String(32), unique=True, index=True, nullable=True)
    first_name: Mapped[str] = mapped_column(String(64), nullable=False)
    last_name: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    # "first last", kept in sync for sorting/searching and simple display
    display_name: Mapped[str] = mapped_column(String(129), nullable=False)
    bio: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    avatar_url: Mapped[str | None] = mapped_column(String(512), nullable=True)
    # Privacy: "everybody" or "nobody"
    last_seen_privacy: Mapped[str] = mapped_column(
        String(16), nullable=False, default="everybody", server_default="everybody"
    )
    phone_privacy: Mapped[str] = mapped_column(String(16), nullable=False, default="nobody", server_default="nobody")
    birthday: Mapped[date | None] = mapped_column(Date, nullable=True)
    # Two-step verification ("cloud password"), asked after the login code
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    password_hint: Mapped[str] = mapped_column(String(64), nullable=False, default="", server_default="")
    # Bot accounts have no phone login; they're driven through the Bot API
    is_bot: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    # Index into the 7 Telegram name colours (red, orange, violet, green, cyan, blue, pink); None = automatic
    name_color: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=utcnow)
    last_seen_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)

    def set_name(self, first_name: str, last_name: str = "") -> None:
        self.first_name = first_name
        self.last_name = last_name
        self.display_name = f"{first_name} {last_name}".strip()
