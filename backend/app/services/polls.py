from collections import defaultdict

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models import Poll, PollVote
from app.schemas.message import MessageOut, PollOptionOut, PollOut


async def load_polls(db: AsyncSession, message_ids: list[int]) -> dict[int, tuple[Poll, list[PollVote]]]:
    if not message_ids:
        return {}
    res = await db.execute(select(Poll).options(selectinload(Poll.options)).where(Poll.message_id.in_(message_ids)))
    polls = list(res.scalars().all())
    if not polls:
        return {}
    votes_res = await db.execute(select(PollVote).where(PollVote.poll_id.in_([p.id for p in polls])))
    votes: dict[int, list[PollVote]] = defaultdict(list)
    for v in votes_res.scalars().all():
        votes[v.poll_id].append(v)
    return {p.message_id: (p, votes[p.id]) for p in polls}


def poll_out(poll: Poll, votes: list[PollVote], viewer_id: int | None) -> PollOut:
    by_option: dict[int, list[int]] = defaultdict(list)
    for v in votes:
        by_option[v.option_id].append(v.user_id)
    voters = {v.user_id for v in votes}
    voted = viewer_id is not None and viewer_id in voters
    reveal = poll.quiz and (voted or poll.closed)
    return PollOut(
        id=poll.id,
        question=poll.question,
        options=[
            PollOptionOut(
                text=o.text,
                votes=len(by_option[o.id]),
                chosen=viewer_id in by_option[o.id],
                voters=None if poll.anonymous else by_option[o.id],
            )
            for o in poll.options
        ],
        total_voters=len(voters),
        anonymous=poll.anonymous,
        multiple=poll.multiple,
        quiz=poll.quiz,
        correct_option=poll.correct_option if reveal else None,
        explanation=poll.explanation if reveal else "",
        closed=poll.closed,
        voted=voted,
    )


async def attach_polls(db: AsyncSession, items: list[MessageOut], viewer_id: int | None) -> None:
    ids = [m.id for m in items if m.file_type == "poll"]
    loaded = await load_polls(db, ids)
    for m in items:
        if m.id in loaded:
            poll, votes = loaded[m.id]
            m.poll = poll_out(poll, votes, viewer_id)
