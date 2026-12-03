import re
from base64 import b64decode, b64encode
from datetime import datetime
from struct import unpack_from
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator

from backend.modules.wallet.models import Currency, Transaction

MAX_AMOUNT = 2**63 - 1
Comment = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class CurrencyInput(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    description: Annotated[str, StringConstraints(max_length=1000)] = ""
    icon_symbol: Annotated[str, StringConstraints(min_length=1, max_length=16)] = "🪙"
    icon_png: Annotated[str, StringConstraints(max_length=180_000)] | None = None
    published: bool = False
    allow_rewards: bool = False
    allow_store: bool = False
    allow_gifts: bool = False
    show_in_toolbar: bool = True

    @field_validator("icon_png")
    @classmethod
    def validate_png(cls, value: str | None) -> str | None:
        if value is None:
            return None
        image = b64decode(value, validate=True)
        if len(image) < 45 or image[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR":
            raise ValueError("Нужна иконка PNG.")
        width, height = unpack_from(">II", image, 16)
        if not (0 < width <= 128 and 0 < height <= 128) or not image.endswith(b"IEND\xaeB\x60\x82"):
            raise ValueError("Нужна иконка PNG размером до 128 × 128 пикселей.")
        return value

    def values(self) -> dict:
        return self.model_dump(exclude={"icon_png"}) | {
            "icon_image": b64decode(self.icon_png) if self.icon_png else None,
        }


class CurrencyRead(CurrencyInput):
    id: int
    code: str
    archived_at: datetime | None

    @classmethod
    def from_record(cls, currency: Currency) -> "CurrencyRead":
        return cls(
            id=currency.id, code=currency.code, name=currency.name, description=currency.description,
            icon_symbol=currency.icon_symbol,
            icon_png=b64encode(currency.icon_image).decode("ascii") if currency.icon_image else None,
            published=currency.published, allow_rewards=currency.allow_rewards, allow_store=currency.allow_store,
            allow_gifts=currency.allow_gifts, show_in_toolbar=currency.show_in_toolbar,
            archived_at=currency.archived_at,
        )


class Adjustment(BaseModel):
    currency_id: int
    amount: int
    operation_key: UUID
    comment: Comment

    @field_validator("amount", mode="before")
    @classmethod
    def validate_amount(cls, value: object) -> int:
        if isinstance(value, str) and re.fullmatch(r"-?[0-9]{1,19}", value):
            value = int(value)
        if type(value) is not int or value == 0 or abs(value) > MAX_AMOUNT:
            raise ValueError("Укажите ненулевое целое количество валюты.")
        return value


class ReversalInput(BaseModel):
    operation_key: UUID
    comment: Comment


class TransactionRead(BaseModel):
    id: str
    currency_id: int
    amount: str
    balance_before: str
    balance_after: str
    source: str
    comment: str
    created_at: datetime
    reversal_of_id: str | None
    reversed: bool = False

    @classmethod
    def from_record(cls, record: Transaction, *, reversed: bool = False) -> "TransactionRead":
        return cls(
            id=str(record.id), currency_id=record.currency_id, amount=str(record.amount),
            balance_before=str(record.balance_before), balance_after=str(record.balance_after),
            source=record.source, comment=record.comment, created_at=record.created_at,
            reversal_of_id=str(record.reversal_of_id) if record.reversal_of_id is not None else None,
            reversed=reversed,
        )
