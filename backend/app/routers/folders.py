from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select

from app.core.deps import CurrentUser, DbSession
from app.models import ChatFolder, ChatFolderChat, ChatMember
from app.websocket.manager import manager

router = APIRouter(prefix="/api/folders", tags=["folders"])

MAX_FOLDERS = 10
MAX_FOLDER_CHATS = 200


class FolderIn(BaseModel):
    name: str = Field(min_length=1, max_length=24)
    include_private: bool = False
    include_groups: bool = False
    exclude_read: bool = False
    chat_ids: list[int] = Field(default_factory=list, max_length=MAX_FOLDER_CHATS)

    @field_validator("name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Folder name can't be empty")
        return v


class FolderOut(BaseModel):
    id: int
    name: str
    position: int
    include_private: bool
    include_groups: bool
    exclude_read: bool
    chat_ids: list[int]


class FolderOrder(BaseModel):
    folder_ids: list[int] = Field(max_length=MAX_FOLDERS)


def _out(f: ChatFolder) -> FolderOut:
    return FolderOut(
        id=f.id,
        name=f.name,
        position=f.position,
        include_private=f.include_private,
        include_groups=f.include_groups,
        exclude_read=f.exclude_read,
        chat_ids=sorted(c.chat_id for c in f.chats),
    )


async def _my_folders(db: DbSession, user_id: int) -> list[ChatFolder]:
    res = await db.execute(
        select(ChatFolder).where(ChatFolder.user_id == user_id).order_by(ChatFolder.position, ChatFolder.id)
    )
    return list(res.scalars().all())


async def _get_folder(db: DbSession, user_id: int, folder_id: int) -> ChatFolder:
    folder = await db.get(ChatFolder, folder_id)
    if folder is None or folder.user_id != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Folder not found")
    return folder


async def _valid_chat_ids(db: DbSession, user_id: int, chat_ids: list[int]) -> list[int]:
    """Keep only chats the user is a member of."""
    if not chat_ids:
        return []
    res = await db.execute(
        select(ChatMember.chat_id).where(ChatMember.user_id == user_id, ChatMember.chat_id.in_(set(chat_ids)))
    )
    return sorted(set(res.scalars().all()))


def _check_not_empty(data: FolderIn, chat_ids: list[int]) -> None:
    if not (data.include_private or data.include_groups or chat_ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Add at least one chat or chat type to the folder",
        )


async def _notify(db: DbSession, user_id: int) -> None:
    folders = await _my_folders(db, user_id)
    await manager.send_to_user(user_id, "folders_updated", [_out(f) for f in folders])


@router.get("", response_model=list[FolderOut])
async def list_folders(db: DbSession, user: CurrentUser) -> list[FolderOut]:
    return [_out(f) for f in await _my_folders(db, user.id)]


@router.post("", response_model=FolderOut, status_code=status.HTTP_201_CREATED)
async def create_folder(data: FolderIn, db: DbSession, user: CurrentUser) -> FolderOut:
    count = (await db.execute(select(func.count(ChatFolder.id)).where(ChatFolder.user_id == user.id))).scalar_one()
    if count >= MAX_FOLDERS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"You can have up to {MAX_FOLDERS} folders")
    chat_ids = await _valid_chat_ids(db, user.id, data.chat_ids)
    _check_not_empty(data, chat_ids)
    folder = ChatFolder(
        user_id=user.id,
        name=data.name,
        position=count,
        include_private=data.include_private,
        include_groups=data.include_groups,
        exclude_read=data.exclude_read,
    )
    folder.chats = [ChatFolderChat(chat_id=cid) for cid in chat_ids]
    db.add(folder)
    await db.commit()
    await db.refresh(folder)
    await _notify(db, user.id)
    return _out(folder)


@router.put("/order", response_model=list[FolderOut])
async def reorder_folders(data: FolderOrder, db: DbSession, user: CurrentUser) -> list[FolderOut]:
    folders = {f.id: f for f in await _my_folders(db, user.id)}
    if set(data.folder_ids) != set(folders):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="List every folder exactly once")
    for pos, fid in enumerate(data.folder_ids):
        folders[fid].position = pos
    await db.commit()
    await _notify(db, user.id)
    return [_out(f) for f in await _my_folders(db, user.id)]


@router.put("/{folder_id}", response_model=FolderOut)
async def update_folder(folder_id: int, data: FolderIn, db: DbSession, user: CurrentUser) -> FolderOut:
    folder = await _get_folder(db, user.id, folder_id)
    chat_ids = await _valid_chat_ids(db, user.id, data.chat_ids)
    _check_not_empty(data, chat_ids)
    folder.name = data.name
    folder.include_private = data.include_private
    folder.include_groups = data.include_groups
    folder.exclude_read = data.exclude_read
    folder.chats = [ChatFolderChat(chat_id=cid) for cid in chat_ids]
    await db.commit()
    await db.refresh(folder)
    await _notify(db, user.id)
    return _out(folder)


@router.delete("/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_folder(folder_id: int, db: DbSession, user: CurrentUser) -> None:
    folder = await _get_folder(db, user.id, folder_id)
    await db.delete(folder)
    await db.commit()
    await _notify(db, user.id)
