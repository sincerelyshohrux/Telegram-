from collections.abc import Iterable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Contact


async def contact_names(db: AsyncSession, owner_id: int, user_ids: Iterable[int]) -> dict[int, str]:
    """Names you saved for these users in your contacts."""
    ids = set(user_ids)
    if not ids:
        return {}
    res = await db.execute(select(Contact).where(Contact.owner_id == owner_id, Contact.user_id.in_(ids)))
    return {c.user_id: c.display_name for c in res.scalars().all() if c.display_name}
