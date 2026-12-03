"""Polls and quizzes."""

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import selectinload

from app.core.deps import CurrentUser, DbSession
from app.models import ChatMember, Message, Poll, PollOption, PollVote
from app.schemas.message import MessageOut, PollOut
from app.schemas.user import UserOut
from app.services import chat_service, message_service
from app.services.polls import load_polls, poll_out
from app.services.serializers import user_out
from app.websocket.manager import manager
from app.models import User

router = APIRouter(prefix="/api", tags=["polls"])


class PollCreate(BaseModel):
    question: str = Field(min_length=1, max_length=300)
    options: list[str] = Field(min_length=2, max_length=10)
    anonymous: bool = True
    multiple: bool = False
    quiz: bool = False
    correct_option: int | None = None
    explanation: str = Field(default="", max_length=200)
    reply_to_id: int | None = None
    topic_id: int | None = None

    @field_validator("question")
    @classmethod
    def strip_q(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Ask a question")
        return v

    @field_validator("options")
    @classmethod
    def clean_options(cls, v: list[str]) -> list[str]:
        opts = [o.strip() for o in v if o.strip()]
        if len(opts) < 2:
            raise ValueError("Add at least 2 options")
        if any(len(o) > 100 for o in opts):
            raise ValueError("Options can be up to 100 characters")
        if len({o.lower() for o in opts}) != len(opts):
            raise ValueError("Options must be different")
        return opts

    @model_validator(mode="after")
    def quiz_rules(self) -> "PollCreate":
        if self.quiz:
            if self.multiple:
                raise ValueError("A quiz has one correct answer")
            if self.correct_option is None or not 0 <= self.correct_option < len(self.options):
                raise ValueError("Choose the correct answer")
        else:
            self.correct_option = None
            self.explanation = ""
        return self


class VoteIn(BaseModel):
    option_ids: list[int] = Field(default_factory=list, max_length=10)  # option positions; [] = retract


class PollVotersOut(BaseModel):
    option: int
    users: list[UserOut]


async def _broadcast(db: DbSession, poll: Poll, chat_id: int) -> None:
    """Results are personal (which option *you* chose), so each member gets their own copy."""
    loaded = await load_polls(db, [poll.message_id])
    _, votes = loaded[poll.message_id]
    res = await db.execute(select(ChatMember.user_id).where(ChatMember.chat_id == chat_id))
    for uid in res.scalars().all():
        await manager.send_to_user(
            uid, "poll_updated", {"chat_id": chat_id, "message_id": poll.message_id, "poll": poll_out(poll, votes, uid)}
        )


async def _poll_for(db: DbSession, poll_id: int, user_id: int) -> tuple[Poll, Message]:
    res = await db.execute(select(Poll).options(selectinload(Poll.options)).where(Poll.id == poll_id))
    poll = res.scalar_one_or_none()
    msg = await db.get(Message, poll.message_id) if poll else None
    if poll is None or msg is None or msg.deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Poll not found")
    await chat_service.require_member(db, msg.chat_id, user_id)
    return poll, msg


@router.post("/chats/{chat_id}/polls", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
async def create_poll(chat_id: int, data: PollCreate, db: DbSession, user: CurrentUser) -> MessageOut:
    _, membership = await chat_service.require_member(db, chat_id, user.id)
    out = await message_service.create_message(
        db, chat_id=chat_id, sender=user, membership=membership, text=data.question,
        reply_to_id=data.reply_to_id, file_type="poll", topic_id=data.topic_id,
        poll=Poll(
            question=data.question, anonymous=data.anonymous, multiple=data.multiple, quiz=data.quiz,
            correct_option=data.correct_option, explanation=data.explanation.strip(),
            options=[PollOption(position=i, text=t) for i, t in enumerate(data.options)],
        ),
    )
    return out


@router.post("/polls/{poll_id}/vote", response_model=PollOut)
async def vote(poll_id: int, data: VoteIn, db: DbSession, user: CurrentUser) -> PollOut:
    poll, msg = await _poll_for(db, poll_id, user.id)
    if poll.closed:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This poll is closed")
    chosen = sorted(set(data.option_ids))
    if any(not 0 <= i < len(poll.options) for i in chosen):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown option")
    if len(chosen) > 1 and not poll.multiple:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose one option")
    existing = await db.execute(select(PollVote.id).where(PollVote.poll_id == poll.id, PollVote.user_id == user.id))
    if poll.quiz and existing.first() is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You already answered this quiz")
    if poll.quiz and not chosen:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose an answer")
    await db.execute(delete(PollVote).where(PollVote.poll_id == poll.id, PollVote.user_id == user.id))
    for i in chosen:
        db.add(PollVote(poll_id=poll.id, option_id=poll.options[i].id, user_id=user.id))
    await db.commit()
    await _broadcast(db, poll, msg.chat_id)
    _, votes = (await load_polls(db, [poll.message_id]))[poll.message_id]
    return poll_out(poll, votes, user.id)


@router.post("/polls/{poll_id}/close", response_model=PollOut)
async def close_poll(poll_id: int, db: DbSession, user: CurrentUser) -> PollOut:
    poll, msg = await _poll_for(db, poll_id, user.id)
    if msg.sender_id != user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the author can stop the poll")
    poll.closed = True
    await db.commit()
    await _broadcast(db, poll, msg.chat_id)
    _, votes = (await load_polls(db, [poll.message_id]))[poll.message_id]
    return poll_out(poll, votes, user.id)


@router.get("/polls/{poll_id}/voters", response_model=list[PollVotersOut])
async def poll_voters(poll_id: int, db: DbSession, user: CurrentUser) -> list[PollVotersOut]:
    poll, _ = await _poll_for(db, poll_id, user.id)
    if poll.anonymous:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This poll is anonymous")
    res = await db.execute(
        select(PollVote.option_id, User).join(User, User.id == PollVote.user_id).where(PollVote.poll_id == poll.id).order_by(PollVote.id)
    )
    by_option: dict[int, list[UserOut]] = {o.id: [] for o in poll.options}
    for option_id, u in res.all():
        by_option[option_id].append(user_out(u))
    return [PollVotersOut(option=o.position, users=by_option[o.id]) for o in poll.options]
