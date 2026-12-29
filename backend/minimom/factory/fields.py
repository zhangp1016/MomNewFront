from datetime import date
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, SecretStr, StringConstraints
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..errors import Problem


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, hide_input_in_errors=True)


def clean(value: str) -> str:
    if not value or any(ord(c) < 32 for c in value):
        raise ValueError("Invalid text")
    return value


def valid_day(value: str) -> str:
    if date.fromisoformat(value).isoformat() != value:
        raise ValueError("Expected an ISO calendar day")
    return value


def password(value: SecretStr) -> SecretStr:
    raw = value.get_secret_value()
    if len(raw) < 10 or len(raw) > 128 or not raw.strip():
        raise ValueError("Expected 10 to 128 characters")
    return value


Id = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$")]
Code = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40), AfterValidator(clean)
]
Login = Annotated[
    str, StringConstraints(strip_whitespace=True, to_lower=True, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,63}$")
]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120), AfterValidator(clean)
]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=240, pattern=r"^[^\x00]*$")]
Day = Annotated[str, AfterValidator(valid_day)]
Password = Annotated[SecretStr, AfterValidator(password)]
Count = Annotated[int, Field(ge=1, le=10000000)]
StationKind = Literal["mill", "lathe", "drill", "qc"]


def ensure(condition, code: str, status: int = 409):
    if not condition:
        raise Problem(status, code)


async def record(db: AsyncSession, table, workshop: str, item_id: str):
    row = await db.scalar(select(table).where(table.workshop_id == workshop, table.id == item_id))
    ensure(row is not None, "not_found", 404)
    return row
