from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import UserBlock


async def block_state(db: AsyncSession, me: int, other: int) -> tuple[bool, bool]:
    """(I blocked them, they blocked me)."""
    res = await db.execute(
        select(UserBlock.blocker_id).where(
            or_(
                (UserBlock.blocker_id == me) & (UserBlock.blocked_id == other),
                (UserBlock.blocker_id == other) & (UserBlock.blocked_id == me),
            )
        )
    )
    blockers = set(res.scalars().all())
    return me in blockers, other in blockers


async def blocked_ids(db: AsyncSession, me: int) -> set[int]:
    res = await db.execute(select(UserBlock.blocked_id).where(UserBlock.blocker_id == me))
    return set(res.scalars().all())
