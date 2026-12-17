import time
from uuid import uuid4

from sqlalchemy import JSON, BigInteger, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base


def key() -> str:
    return uuid4().hex


def now() -> int:
    return int(time.time())


class Person(Base):
    __tablename__ = "people"

    id: Mapped[str] = mapped_column(String(96), primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    active: Mapped[bool] = mapped_column(default=True)


class Workshop(Base):
    __tablename__ = "workshops"

    id: Mapped[str] = mapped_column(String(96), primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    timezone: Mapped[str] = mapped_column(String(80))
    active: Mapped[bool] = mapped_column(default=True)


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("person_id", "workshop_id", name="uq_membership"),)

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=key)
    person_id: Mapped[str] = mapped_column(ForeignKey("people.id"))
    workshop_id: Mapped[str] = mapped_column(ForeignKey("workshops.id"))
    active: Mapped[bool] = mapped_column(default=True)
    grants: Mapped[list[str]] = mapped_column(JSON)
    # Empty denies all, null explicitly authorizes every station of this workshop.
    station_ids: Mapped[list[str] | None] = mapped_column(JSON(none_as_null=True))
    file_ids: Mapped[list[str]] = mapped_column(JSON, default=list)


class LoginTicket(Base):
    __tablename__ = "login_tickets"

    digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    membership_id: Mapped[str] = mapped_column(ForeignKey("memberships.id"), index=True)
    expires_at: Mapped[int] = mapped_column(BigInteger, index=True)


class LoginSession(Base):
    __tablename__ = "login_sessions"

    digest: Mapped[str] = mapped_column(String(64), primary_key=True)
    membership_id: Mapped[str] = mapped_column(ForeignKey("memberships.id"), index=True)
    expires_at: Mapped[int] = mapped_column(BigInteger, index=True)
    area_id: Mapped[str | None] = mapped_column(ForeignKey("workshop_areas.id"))


class Audit(Base):
    """Append-only identity events. Do not store bearer credentials or request bodies."""

    __tablename__ = "audit_events"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=key)
    recorded_at: Mapped[int] = mapped_column(BigInteger, default=now, index=True)
    request_id: Mapped[str] = mapped_column(String(64))
    event: Mapped[str] = mapped_column(String(64))
    person_id: Mapped[str | None] = mapped_column(String(96))
    workshop_id: Mapped[str | None] = mapped_column(String(96))
