"""Address book: save people by phone number under your own name for them."""

from fastapi import APIRouter, HTTPException, Response, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.core.deps import CurrentUser, DbSession
from app.models import Contact, User
from app.schemas.auth import normalize_phone
from app.schemas.user import UserOut
from app.services.serializers import user_out

router = APIRouter(prefix="/api/contacts", tags=["contacts"])


class ContactOut(BaseModel):
    user: UserOut
    first_name: str
    last_name: str
    note: str


class ContactFields(BaseModel):
    first_name: str = Field(min_length=1, max_length=64)
    last_name: str = Field(default="", max_length=64)
    note: str = Field(default="", max_length=255)

    @field_validator("first_name")
    @classmethod
    def strip_first(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("First name is required")
        return v

    @field_validator("last_name", "note")
    @classmethod
    def strip(cls, v: str) -> str:
        return v.strip()


class ContactCreate(ContactFields):
    phone: str | None = Field(default=None, max_length=32)
    user_id: int | None = None  # add someone you already know (e.g. from a chat)

    @field_validator("phone")
    @classmethod
    def phone_format(cls, v: str | None) -> str | None:
        return normalize_phone(v) if v and v.strip() else None


def _out(c: Contact) -> ContactOut:
    return ContactOut(user=user_out(c.user), first_name=c.first_name, last_name=c.last_name, note=c.note)


async def _load(db: DbSession, owner_id: int, user_id: int) -> Contact | None:
    res = await db.execute(
        select(Contact).options(selectinload(Contact.user)).where(Contact.owner_id == owner_id, Contact.user_id == user_id)
    )
    return res.scalar_one_or_none()


@router.get("", response_model=list[ContactOut])
async def list_contacts(db: DbSession, user: CurrentUser) -> list[ContactOut]:
    res = await db.execute(
        select(Contact).options(selectinload(Contact.user)).where(Contact.owner_id == user.id)
    )
    items = sorted(res.scalars().all(), key=lambda c: c.display_name.lower())
    return [_out(c) for c in items]


@router.post("", response_model=ContactOut, status_code=status.HTTP_201_CREATED)
async def add_contact(data: ContactCreate, db: DbSession, user: CurrentUser) -> ContactOut:
    if data.user_id is not None:
        target = await db.get(User, data.user_id)
    elif data.phone:
        target = (await db.execute(select(User).where(User.phone == data.phone))).scalar_one_or_none()
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Enter a phone number")
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This person isn't on Chatgram yet")
    if target.id == user.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You can't add yourself")
    contact = await _load(db, user.id, target.id)
    if contact is None:
        contact = Contact(owner_id=user.id, user_id=target.id, first_name=data.first_name)
        db.add(contact)
    contact.first_name, contact.last_name, contact.note = data.first_name, data.last_name, data.note
    await db.commit()
    contact = await _load(db, user.id, target.id)
    assert contact is not None
    return _out(contact)


@router.put("/{user_id}", response_model=ContactOut)
async def update_contact(user_id: int, data: ContactFields, db: DbSession, user: CurrentUser) -> ContactOut:
    contact = await _load(db, user.id, user_id)
    if contact is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")
    contact.first_name, contact.last_name, contact.note = data.first_name, data.last_name, data.note
    await db.commit()
    return _out(contact)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_contact(user_id: int, db: DbSession, user: CurrentUser) -> Response:
    contact = await _load(db, user.id, user_id)
    if contact is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")
    await db.delete(contact)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
