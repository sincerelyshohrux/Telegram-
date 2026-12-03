"""Stories: 24-hour photo/video posts shown to your contacts."""

import asyncio
import logging
from datetime import datetime, timedelta

from fastapi import APIRouter, File, Form, HTTPException, Response, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import settings
from app.core.deps import CurrentUser, DbSession
from app.database import SessionLocal, utcnow
from app.models import Story, StoryView, User
from app.schemas.user import UserOut
from app.services.chat_service import contact_ids
from app.services.serializers import user_out
from app.services.storage import get_storage
from app.websocket.manager import manager

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/stories", tags=["stories"])


class StoryOut(BaseModel):
    id: int
    user_id: int
    kind: str
    url: str
    caption: str
    duration: int | None
    created_at: datetime
    expires_at: datetime
    seen: bool = False
    my_reaction: str | None = None
    views_count: int | None = None  # only for your own stories


class StoryGroupOut(BaseModel):
    user: UserOut
    stories: list[StoryOut]
    has_unseen: bool


class StoryViewerOut(BaseModel):
    user: UserOut
    viewed_at: datetime
    reaction: str | None


class ReactionIn(BaseModel):
    emoji: str | None = Field(default=None, max_length=16)


def _out(s: Story, *, seen: bool = False, reaction: str | None = None, views: int | None = None) -> StoryOut:
    return StoryOut(
        id=s.id,
        user_id=s.user_id,
        kind=s.kind,
        url=s.file_url,
        caption=s.caption,
        duration=s.duration,
        created_at=s.created_at,
        expires_at=s.expires_at,
        seen=seen,
        my_reaction=reaction,
        views_count=views,
    )


async def _views_count(db: AsyncSession, story_id: int) -> int:
    res = await db.execute(select(func.count()).select_from(StoryView).where(StoryView.story_id == story_id))
    return int(res.scalar_one())


async def _visible_story(db: AsyncSession, story_id: int, viewer_id: int) -> Story:
    res = await db.execute(select(Story).where(Story.id == story_id, Story.expires_at > utcnow()))
    story = res.scalar_one_or_none()
    if story is None or (story.user_id != viewer_id and story.user_id not in await contact_ids(db, viewer_id)):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found")
    return story


async def purge_expired(db: AsyncSession) -> int:
    """Delete expired stories and their files."""
    res = await db.execute(select(Story).where(Story.expires_at <= utcnow()))
    expired = list(res.scalars().all())
    if not expired:
        return 0
    storage = get_storage()
    for s in expired:
        await storage.delete(s.file_key)
    await db.execute(delete(Story).where(Story.id.in_([s.id for s in expired])))
    await db.commit()
    return len(expired)


async def cleanup_loop(interval: int = 600) -> None:
    while True:
        try:
            async with SessionLocal() as db:
                await purge_expired(db)
        except Exception:  # pragma: no cover - best effort
            log.exception("Story cleanup failed")
        await asyncio.sleep(interval)


@router.get("", response_model=list[StoryGroupOut])
async def story_feed(db: DbSession, user: CurrentUser) -> list[StoryGroupOut]:
    """Active stories of you and your contacts, grouped by author (yours first, then unseen)."""
    authors = await contact_ids(db, user.id) | {user.id}
    res = await db.execute(
        select(Story)
        .where(Story.user_id.in_(authors), Story.expires_at > utcnow())
        .options(selectinload(Story.user))
        .order_by(Story.created_at, Story.id)
    )
    stories = list(res.scalars().all())
    if not stories:
        return []
    ids = [s.id for s in stories]
    seen_res = await db.execute(
        select(StoryView.story_id, StoryView.reaction).where(
            StoryView.story_id.in_(ids), StoryView.viewer_id == user.id
        )
    )
    seen = dict(seen_res.all())
    counts: dict[int, int] = {}
    own = [s.id for s in stories if s.user_id == user.id]
    if own:
        cnt = await db.execute(
            select(StoryView.story_id, func.count()).where(StoryView.story_id.in_(own)).group_by(StoryView.story_id)
        )
        counts = dict(cnt.all())

    groups: dict[int, StoryGroupOut] = {}
    for s in stories:
        mine = s.user_id == user.id
        out = _out(
            s,
            seen=mine or s.id in seen,
            reaction=seen.get(s.id),
            views=counts.get(s.id, 0) if mine else None,
        )
        g = groups.get(s.user_id)
        if g is None:
            g = groups[s.user_id] = StoryGroupOut(
                user=user_out(s.user, include_phone=mine), stories=[], has_unseen=False
            )
        g.stories.append(out)
        g.has_unseen = g.has_unseen or not out.seen

    def sort_key(g: StoryGroupOut):
        return (g.user.id != user.id, not g.has_unseen, -g.stories[-1].created_at.timestamp())

    return sorted(groups.values(), key=sort_key)


@router.post("", response_model=StoryOut, status_code=status.HTTP_201_CREATED)
async def create_story(
    db: DbSession,
    user: CurrentUser,
    file: UploadFile = File(..., description="Photo or video"),
    caption: str = Form(default="", max_length=1024),
    duration: int | None = Form(default=None, ge=0, le=600),
) -> StoryOut:
    storage = get_storage()
    stored = await storage.save(file, "stories", settings.MAX_STORY_SIZE_MB * 1024 * 1024)
    if stored.kind not in ("image", "video"):
        await storage.delete(stored.key)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="A story must be a photo or a video")
    now = utcnow()
    story = Story(
        user_id=user.id,
        kind=stored.kind,
        file_key=stored.key,
        file_url=stored.url,
        caption=caption.strip(),
        duration=duration if stored.kind == "video" else None,
        created_at=now,
        expires_at=now + timedelta(hours=settings.STORY_TTL_HOURS),
    )
    db.add(story)
    await db.commit()
    await db.refresh(story)
    audience = await contact_ids(db, user.id) | {user.id}
    await manager.send_to_users(audience, "story_new", {"user_id": user.id, "story_id": story.id})
    return _out(story, seen=True, views=0)


@router.post("/{story_id}/view", status_code=status.HTTP_204_NO_CONTENT)
async def view_story(story_id: int, db: DbSession, user: CurrentUser) -> Response:
    story = await _visible_story(db, story_id, user.id)
    if story.user_id != user.id:
        res = await db.execute(
            select(StoryView).where(StoryView.story_id == story.id, StoryView.viewer_id == user.id)
        )
        if res.scalar_one_or_none() is None:
            db.add(StoryView(story_id=story.id, viewer_id=user.id))
            await db.commit()
            await manager.send_to_user(
                story.user_id, "story_views", {"story_id": story.id, "views_count": await _views_count(db, story.id)}
            )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/{story_id}/reaction", status_code=status.HTTP_204_NO_CONTENT)
async def react_story(story_id: int, body: ReactionIn, db: DbSession, user: CurrentUser) -> Response:
    story = await _visible_story(db, story_id, user.id)
    if story.user_id == user.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You can't react to your own story")
    res = await db.execute(select(StoryView).where(StoryView.story_id == story.id, StoryView.viewer_id == user.id))
    view = res.scalar_one_or_none()
    if view is None:
        view = StoryView(story_id=story.id, viewer_id=user.id)
        db.add(view)
    view.reaction = body.emoji or None
    await db.commit()
    await manager.send_to_user(
        story.user_id, "story_views", {"story_id": story.id, "views_count": await _views_count(db, story.id)}
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{story_id}/views", response_model=list[StoryViewerOut])
async def story_viewers(story_id: int, db: DbSession, user: CurrentUser) -> list[StoryViewerOut]:
    story = await _visible_story(db, story_id, user.id)
    if story.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the author can see viewers")
    res = await db.execute(
        select(StoryView)
        .where(StoryView.story_id == story.id)
        .options(selectinload(StoryView.viewer))
        .order_by(StoryView.reaction.is_(None), StoryView.viewed_at.desc())
    )
    return [StoryViewerOut(user=user_out(v.viewer), viewed_at=v.viewed_at, reaction=v.reaction) for v in res.scalars()]


@router.delete("/{story_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_story(story_id: int, db: DbSession, user: CurrentUser) -> Response:
    res = await db.execute(select(Story).where(Story.id == story_id, Story.user_id == user.id))
    story = res.scalar_one_or_none()
    if story is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Story not found")
    await get_storage().delete(story.file_key)
    await db.delete(story)
    await db.commit()
    audience = await contact_ids(db, user.id) | {user.id}
    await manager.send_to_users(audience, "story_deleted", {"user_id": user.id, "story_id": story_id})
    return Response(status_code=status.HTTP_204_NO_CONTENT)
