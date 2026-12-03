from sqlalchemy import Boolean, ForeignKey, Integer, String, UniqueConstraint, false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class ChatFolder(Base):
    """A user's own chat folder (like Telegram's "Chat Folders")."""

    __tablename__ = "chat_folders"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(32), nullable=False)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    # Rules: whole chat types and/or hand-picked chats
    include_private: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    include_groups: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    exclude_read: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    include_channels: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
    emoji: Mapped[str] = mapped_column(String(16), nullable=False, default="", server_default="")
    color: Mapped[int | None] = mapped_column(Integer, nullable=True)  # tag colour index, 0-6

    chats: Mapped[list["ChatFolderChat"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, lazy="selectin"
    )


class ChatFolderChat(Base):
    __tablename__ = "chat_folder_chats"
    __table_args__ = (UniqueConstraint("folder_id", "chat_id", name="uq_chat_folder_chats"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    folder_id: Mapped[int] = mapped_column(ForeignKey("chat_folders.id", ondelete="CASCADE"), nullable=False)
    chat_id: Mapped[int] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), index=True, nullable=False)
    # True = "Excluded chats": never shown in this folder
    excluded: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=false())
