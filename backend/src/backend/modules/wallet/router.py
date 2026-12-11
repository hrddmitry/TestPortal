from datetime import datetime, timezone
from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.modules.auth.membership import lock_access_changes, lock_and_check_permission
from backend.modules.auth.permissions import require_permission
from backend.modules.permissions.section_access import resolve_access
from backend.modules.users.public_api import get_colleague, get_colleague_ids
from backend.modules.users.models import User
from backend.modules.wallet.models import Balance, Currency, Transaction
from backend.modules.wallet.public_api import WalletConflict, record_transaction
from backend.modules.wallet.schemas import Adjustment, CurrencyInput, CurrencyRead, MAX_AMOUNT, ReversalInput, TransactionRead

router = APIRouter(prefix="/api/wallet", tags=["wallet"])
Db = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(require_permission())]
CatalogManager = Annotated[User, Depends(require_permission("settings.currencies_manage"))]


class WalletRead(BaseModel):
    currencies: list[CurrencyRead]
    balances: dict[int, str]


class ColleaguesWalletRead(BaseModel):
    currencies: list[CurrencyRead]
    balances: dict[int, dict[int, str]]


class HistoryRead(BaseModel):
    currencies: list[CurrencyRead]
    items: list[TransactionRead]
    next_before: str | None


def require_colleague_wallet(db: Session, actor: User) -> set[str]:
    codes = resolve_access(db, actor).codes if actor.is_active and actor.deleted_at is None else set()
    if not {"colleagues.view", "colleagues.wallet_manage"} <= codes:
        raise HTTPException(403, "Нет доступа к кошелькам коллег.")
    return codes


def list_currencies(db: Session, *conditions) -> list[CurrencyRead]:
    records = db.scalars(select(Currency).where(*conditions).order_by(Currency.name, Currency.id))
    return [CurrencyRead.from_record(record) for record in records]


@router.get("/me", response_model=WalletRead)
def own_wallet(db: Db, actor: CurrentUser) -> WalletRead:
    return WalletRead(
        currencies=list_currencies(db, Currency.published, Currency.show_in_toolbar, Currency.archived_at.is_(None)),
        balances={currency_id: str(amount) for currency_id, amount in db.execute(
            select(Balance.currency_id, Balance.amount)
            .join(Currency, Currency.id == Balance.currency_id)
            .where(Balance.user_id == actor.id, Currency.published, Currency.show_in_toolbar, Currency.archived_at.is_(None))
        )},
    )


@router.get("/colleagues", response_model=ColleaguesWalletRead)
def colleagues_wallets(db: Db, actor: CurrentUser) -> ColleaguesWalletRead:
    codes = require_colleague_wallet(db, actor)
    ids = get_colleague_ids(db, include_inactive="users.manage" in codes)
    currencies = list_currencies(db, Currency.archived_at.is_(None))
    balances: dict[int, dict[int, str]] = {}
    for user_id, currency_id, amount in db.execute(
        select(Balance.user_id, Balance.currency_id, Balance.amount)
        .join(Currency, Currency.id == Balance.currency_id)
        .where(Balance.user_id.in_(ids), Balance.amount > 0, Currency.archived_at.is_(None))
    ):
        balances.setdefault(user_id, {})[currency_id] = str(amount)
    return ColleaguesWalletRead(currencies=currencies, balances=balances)


def history(db: Session, user_id: int, currency_id: int | None, before: int | None) -> HistoryRead:
    query = select(Transaction).join(Currency, Currency.id == Transaction.currency_id).where(
        Transaction.user_id == user_id, Currency.archived_at.is_(None),
    )
    if currency_id is not None:
        query = query.where(Transaction.currency_id == currency_id)
    if before is not None:
        query = query.where(Transaction.id < before)
    records = list(db.scalars(query.order_by(Transaction.id.desc()).limit(51)))
    page = records[:50]
    reversed_ids = set(db.scalars(select(Transaction.reversal_of_id).where(
        Transaction.reversal_of_id.in_([item.id for item in page])
    )))
    currency_ids = select(Transaction.currency_id).where(Transaction.user_id == user_id)
    return HistoryRead(
        currencies=list_currencies(db, Currency.archived_at.is_(None),
                                   or_(Currency.published, Currency.id.in_(currency_ids))),
        items=[TransactionRead.from_record(item, reversed=item.id in reversed_ids) for item in page],
        next_before=str(page[-1].id) if len(records) > 50 else None,
    )


Cursor = Annotated[int | None, Query(gt=0, le=MAX_AMOUNT)]


@router.get("/me/history", response_model=HistoryRead)
def own_history(db: Db, actor: CurrentUser, currency_id: int | None = None, before: Cursor = None) -> HistoryRead:
    return history(db, actor.id, currency_id, before)


@router.get("/colleagues/{user_id}/history", response_model=HistoryRead)
def colleague_history(
    db: Db, actor: CurrentUser, user_id: int, currency_id: int | None = None, before: Cursor = None,
) -> HistoryRead:
    require_colleague_wallet(db, actor)
    if get_colleague(db, user_id) is None:
        raise HTTPException(404, "Сотрудник не найден.")
    return history(db, user_id, currency_id, before)


@router.get("/currencies", response_model=list[CurrencyRead])
def catalog(db: Db, actor: CatalogManager) -> list[CurrencyRead]:
    return list_currencies(db)


@router.post("/currencies", response_model=CurrencyRead, status_code=201)
def create_currency(db: Db, actor: CatalogManager, form: CurrencyInput) -> CurrencyRead:
    lock_and_check_permission(db, actor, "settings.currencies_manage")
    currency = Currency(code=uuid4().hex, **form.values())
    db.add(currency)
    db.flush()
    response = CurrencyRead.from_record(currency)
    db.commit()
    return response


@router.put("/currencies/{currency_id}", response_model=CurrencyRead)
def edit_currency(db: Db, actor: CatalogManager, currency_id: int, form: CurrencyInput) -> CurrencyRead:
    lock_and_check_permission(db, actor, "settings.currencies_manage")
    currency = db.get(Currency, currency_id, with_for_update=True)
    if currency is None:
        raise HTTPException(404, "Валюта не найдена.")
    if currency.archived_at is not None and form.published:
        raise HTTPException(409, "Сначала верните валюту из архива.")
    for field, value in form.values().items():
        setattr(currency, field, value)
    response = CurrencyRead.from_record(currency)
    db.commit()
    return response


@router.put("/currencies/{currency_id}/archive", response_model=CurrencyRead)
def archive_currency(db: Db, actor: CatalogManager, currency_id: int, archived: bool) -> CurrencyRead:
    lock_and_check_permission(db, actor, "settings.currencies_manage")
    currency = db.get(Currency, currency_id, with_for_update=True)
    if currency is None:
        raise HTTPException(404, "Валюта не найдена.")
    if archived:
        currency.archived_at = currency.archived_at or datetime.now(timezone.utc)
        currency.published = False
    else:
        currency.archived_at = None
    response = CurrencyRead.from_record(currency)
    db.commit()
    return response


@router.post("/colleagues/{user_id}/transactions", response_model=TransactionRead)
def adjust_wallet(db: Db, actor: CurrentUser, user_id: int, form: Adjustment) -> TransactionRead:
    lock_access_changes(db)
    db.refresh(actor)
    require_colleague_wallet(db, actor)
    user = get_colleague(db, user_id)
    if user is None:
        raise HTTPException(404, "Сотрудник не найден.")
    try:
        transaction = record_transaction(
            db, user_id=user_id, currency_id=form.currency_id, amount=form.amount, source="manual",
            operation_key=str(form.operation_key), comment=form.comment, actor_id=actor.id,
        )
    except WalletConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    response = TransactionRead.from_record(transaction)
    db.commit()
    return response


@router.post("/colleagues/{user_id}/transactions/{transaction_id}/reverse", response_model=TransactionRead)
def reverse_adjustment(
    db: Db, actor: CurrentUser, user_id: int, transaction_id: Annotated[int, Path(gt=0, le=MAX_AMOUNT)],
    form: ReversalInput,
) -> TransactionRead:
    lock_access_changes(db)
    db.refresh(actor)
    require_colleague_wallet(db, actor)
    user = get_colleague(db, user_id)
    original = db.get(Transaction, transaction_id)
    if user is None or original is None or original.user_id != user_id or original.source != "manual":
        raise HTTPException(404, "Ручная операция не найдена.")
    try:
        transaction = record_transaction(
            db, user_id=user_id, currency_id=original.currency_id, amount=-original.amount, source="manual",
            operation_key=str(form.operation_key), comment=form.comment, actor_id=actor.id, reversal_of_id=original.id,
        )
    except WalletConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    response = TransactionRead.from_record(transaction)
    db.commit()
    return response
