import json
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, UploadFile, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import CurrentUser, DbSession
from app.models import Sticker, StickerSet, UserStickerSet
from app.services.storage import get_storage

router = APIRouter(prefix="/api/stickers", tags=["stickers"])

MAX_STICKER_BYTES = 1024 * 1024  # 1 MB
MAX_STICKERS_PER_SET = 120
MAX_OWN_SETS = 20
DEFAULT_SET_TITLE = "Chatty"
_DEFAULT_FILE = Path(__file__).resolve().parent.parent / "default_stickers.json"


class StickerOut(BaseModel):
    id: int
    set_id: int
    url: str
    emoji: str


class StickerSetOut(BaseModel):
    id: int
    title: str
    is_default: bool
    is_mine: bool
    installed: bool
    stickers: list[StickerOut]


class StickerSetCreate(BaseModel):
    title: str = Field(min_length=1, max_length=64)

    @field_validator("title")
    @classmethod
    def strip(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("Title can't be empty")
        return v


async def ensure_default_set(db: AsyncSession) -> StickerSet:
    """The built-in "Chatty" set (images live in the frontend at /stickers/chatty/)."""
    res = await db.execute(select(StickerSet).where(StickerSet.is_default.is_(True)))
    existing = res.scalars().first()
    if existing is not None:
        return existing
    items = json.loads(_DEFAULT_FILE.read_text(encoding="utf-8"))
    default = StickerSet(title=DEFAULT_SET_TITLE, owner_id=None, is_default=True)
    default.stickers = [
        Sticker(url=f"/stickers/chatty/{it['file']}", emoji=it["emoji"], position=i) for i, it in enumerate(items)
    ]
    db.add(default)
    await db.commit()
    await db.refresh(default)
    return default


def _out(s: StickerSet, user_id: int, installed_ids: set[int]) -> StickerSetOut:
    return StickerSetOut(
        id=s.id,
        title=s.title,
        is_default=s.is_default,
        is_mine=s.owner_id == user_id,
        installed=s.is_default or s.id in installed_ids,
        stickers=[StickerOut(id=st.id, set_id=s.id, url=st.url, emoji=st.emoji) for st in s.stickers],
    )


async def _installed_ids(db: AsyncSession, user_id: int) -> set[int]:
    res = await db.execute(select(UserStickerSet.set_id).where(UserStickerSet.user_id == user_id))
    return set(res.scalars().all())


async def _get_set(db: AsyncSession, set_id: int) -> StickerSet:
    s = await db.get(StickerSet, set_id)
    if s is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sticker set not found")
    return s


async def _own_set(db: AsyncSession, set_id: int, user_id: int) -> StickerSet:
    s = await _get_set(db, set_id)
    if s.owner_id != user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You can only edit your own sticker sets")
    return s


@router.get("/sets", response_model=list[StickerSetOut])
async def my_sets(db: DbSession, user: CurrentUser) -> list[StickerSetOut]:
    """Sets shown in the sticker panel: the built-in set first, then added sets."""
    default = await ensure_default_set(db)
    installed = await _installed_ids(db, user.id)
    res = await db.execute(
        select(StickerSet)
        .join(UserStickerSet, UserStickerSet.set_id == StickerSet.id)
        .where(UserStickerSet.user_id == user.id)
        .order_by(UserStickerSet.created_at.desc())
    )
    sets = [default] + [s for s in res.scalars().all() if not s.is_default]
    return [_out(s, user.id, installed) for s in sets]


@router.get("/sets/{set_id}", response_model=StickerSetOut)
async def get_set(set_id: int, db: DbSession, user: CurrentUser) -> StickerSetOut:
    return _out(await _get_set(db, set_id), user.id, await _installed_ids(db, user.id))


@router.get("/by-sticker/{sticker_id}", response_model=StickerSetOut)
async def set_of_sticker(sticker_id: int, db: DbSession, user: CurrentUser) -> StickerSetOut:
    sticker = await db.get(Sticker, sticker_id)
    if sticker is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This sticker set was deleted")
    return _out(await _get_set(db, sticker.set_id), user.id, await _installed_ids(db, user.id))


@router.post("/sets", response_model=StickerSetOut, status_code=status.HTTP_201_CREATED)
async def create_set(data: StickerSetCreate, db: DbSession, user: CurrentUser) -> StickerSetOut:
    count = (await db.execute(select(func.count(StickerSet.id)).where(StickerSet.owner_id == user.id))).scalar_one()
    if count >= MAX_OWN_SETS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"You can create up to {MAX_OWN_SETS} sets")
    s = StickerSet(title=data.title, owner_id=user.id)
    s.stickers = []
    db.add(s)
    await db.flush()
    db.add(UserStickerSet(user_id=user.id, set_id=s.id))
    await db.commit()
    await db.refresh(s)
    return _out(s, user.id, {s.id})


@router.post("/sets/{set_id}/stickers", response_model=StickerSetOut, status_code=status.HTTP_201_CREATED)
async def add_sticker(
    set_id: int,
    db: DbSession,
    user: CurrentUser,
    file: UploadFile = File(..., description="PNG, WEBP or GIF, up to 1 MB"),
    emoji: str = Form(default="🙂", max_length=16),
) -> StickerSetOut:
    s = await _own_set(db, set_id, user.id)
    if len(s.stickers) >= MAX_STICKERS_PER_SET:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This set is full")
    storage = get_storage()
    stored = await storage.save(file, "stickers", MAX_STICKER_BYTES)
    if not stored.is_image:
        await storage.delete(stored.key)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="A sticker must be a PNG, WEBP or GIF image")
    db.add(
        Sticker(
            set_id=s.id,
            url=stored.url,
            file_key=stored.key,
            emoji=emoji.strip() or "🙂",
            position=(max((st.position for st in s.stickers), default=-1) + 1),
        )
    )
    await db.commit()
    await db.refresh(s)
    return _out(s, user.id, await _installed_ids(db, user.id))


@router.delete("/stickers/{sticker_id}", response_model=StickerSetOut)
async def delete_sticker(sticker_id: int, db: DbSession, user: CurrentUser) -> StickerSetOut:
    sticker = await db.get(Sticker, sticker_id)
    if sticker is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sticker not found")
    s = await _own_set(db, sticker.set_id, user.id)
    # The image file is kept: messages that already used the sticker still show it
    await db.delete(sticker)
    await db.commit()
    await db.refresh(s)
    return _out(s, user.id, await _installed_ids(db, user.id))


@router.post("/sets/{set_id}/install", response_model=StickerSetOut)
async def install_set(set_id: int, db: DbSession, user: CurrentUser) -> StickerSetOut:
    s = await _get_set(db, set_id)
    installed = await _installed_ids(db, user.id)
    if not s.is_default and s.id not in installed:
        db.add(UserStickerSet(user_id=user.id, set_id=s.id))
        await db.commit()
        installed.add(s.id)
    return _out(s, user.id, installed)


@router.delete("/sets/{set_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_set(set_id: int, db: DbSession, user: CurrentUser) -> None:
    """Remove a set from your panel; deleting your own set removes it for everyone."""
    s = await _get_set(db, set_id)
    if s.is_default:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="The built-in set can't be removed")
    if s.owner_id == user.id:
        await db.delete(s)
    else:
        res = await db.execute(
            select(UserStickerSet).where(UserStickerSet.user_id == user.id, UserStickerSet.set_id == s.id)
        )
        link = res.scalar_one_or_none()
        if link is not None:
            await db.delete(link)
    await db.commit()
