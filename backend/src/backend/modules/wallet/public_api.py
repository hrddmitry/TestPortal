from base64 import b64encode
from typing import Literal, TypedDict

from sqlalchemy import case, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from backend.modules.wallet.models import Balance, Currency, Transaction
from backend.modules.wallet.schemas import MAX_AMOUNT

Purpose = Literal["reward", "store", "gift"]
PURPOSE_COLUMNS = {
    "reward": Currency.allow_rewards,
    "store": Currency.allow_store,
    "gift": Currency.allow_gifts,
}


class WalletConflict(Exception):
    pass


class CurrencyOption(TypedDict):
    id: int
    name: str
    icon_png: str | None


def balance_amount(db: Session, user_id: int, currency_id: int) -> int:
    return db.scalar(select(Balance.amount).where(Balance.user_id == user_id, Balance.currency_id == currency_id)) or 0


def _available_for(purpose: Purpose):
    return Currency.published, Currency.archived_at.is_(None), PURPOSE_COLUMNS[purpose]


def available_currencies(db: Session, purpose: Purpose) -> list[Currency]:
    return list(db.scalars(
        select(Currency)
        .where(*_available_for(purpose))
        .order_by(Currency.name, Currency.id)
    ))


def available_currency_ids(purpose: Purpose, currency_id: int | None = None):
    statement = select(Currency.id).where(*_available_for(purpose))
    return statement if currency_id is None else statement.where(Currency.id == currency_id)


def available_currency_labels(db: Session, purpose: Purpose) -> dict[int, str]:
    return dict(db.execute(
        select(Currency.id, Currency.name).where(*_available_for(purpose)).order_by(Currency.name, Currency.id)
    ).all())


def available_currency_options(
    db: Session, purpose: Purpose, *, currency_ids: set[int] | None = None,
) -> list[CurrencyOption]:
    statement = select(Currency.id, Currency.name, Currency.icon_image).where(*_available_for(purpose))
    if currency_ids is not None:
        if not currency_ids:
            return []
        statement = statement.where(Currency.id.in_(currency_ids))
    rows = db.execute(statement.order_by(Currency.name, Currency.id))
    return [
        {"id": currency_id, "name": name, "icon_png": b64encode(image).decode("ascii") if image else None}
        for currency_id, name, image in rows
    ]


def currency_labels(db: Session, currency_ids: set[int]) -> dict[int, str]:
    if not currency_ids:
        return {}
    return dict(db.execute(
        select(Currency.id, Currency.name).where(Currency.id.in_(currency_ids), Currency.archived_at.is_(None)),
    ).all())


def currency_icons(db: Session, currency_ids: set[int]) -> dict[int, str]:
    if not currency_ids:
        return {}
    rows = db.execute(select(Currency.id, Currency.icon_image).where(
        Currency.id.in_(currency_ids), Currency.archived_at.is_(None), Currency.icon_image.is_not(None),
    ))
    return {currency_id: b64encode(image).decode("ascii") for currency_id, image in rows}


def reporting_transactions(source: str):
    """Поля журнала, доступные модулю-источнику для отчёта."""
    return select(
        Transaction.id,
        Transaction.user_id,
        Transaction.balance_before,
        Transaction.amount,
        Transaction.balance_after,
        case((Currency.archived_at.is_(None), Currency.name)).label("currency_name"),
    ).join(Currency, Currency.id == Transaction.currency_id).where(Transaction.source == source)


def record_transaction(
    db: Session,
    *,
    user_id: int,
    currency_id: int,
    amount: int,
    source: str,
    operation_key: str,
    comment: str,
    actor_id: int | None = None,
    purpose: Purpose | None = None,
    reversal_of_id: int | None = None,
) -> Transaction:
    """Записывает операцию в транзакции вызывающего модуля."""
    if type(amount) is not int or not amount or abs(amount) > MAX_AMOUNT:
        raise WalletConflict("Укажите ненулевое целое количество валюты.")

    lookup = select(Transaction).where(Transaction.source == source, Transaction.operation_key == operation_key)

    def replay(existing: Transaction) -> Transaction:
        if (existing.user_id, existing.currency_id, existing.amount, existing.actor_id,
            existing.comment, existing.reversal_of_id) != (
            user_id, currency_id, amount, actor_id, comment, reversal_of_id,
        ):
            raise WalletConflict("Этот ключ уже использован для другой операции.")
        return existing

    if existing := db.scalar(lookup):
        return replay(existing)

    # Блокируем изменение настроек валюты до фиксации операции.
    currency = db.scalar(select(Currency).where(Currency.id == currency_id).with_for_update(read=True))
    if currency is None:
        raise WalletConflict("Валюта не найдена.")

    db.execute(insert(Balance).values(user_id=user_id, currency_id=currency_id).on_conflict_do_nothing())
    balance = db.get(Balance, (user_id, currency_id), populate_existing=True, with_for_update=True)
    if existing := db.scalar(lookup):
        return replay(existing)

    if reversal_of_id is None:
        if not currency.published or currency.archived_at is not None:
            raise WalletConflict("Операции доступны для опубликованной валюты.")
        if purpose and not getattr(currency, PURPOSE_COLUMNS[purpose].key):
            raise WalletConflict("Валюта недоступна для этой операции.")
    else:
        original = db.get(Transaction, reversal_of_id)
        if original is None or original.reversal_of_id is not None or (
            original.user_id, original.currency_id, -original.amount
        ) != (user_id, currency_id, amount):
            raise WalletConflict("Эту операцию нельзя отменить.")
        if db.scalar(select(Transaction.id).where(Transaction.reversal_of_id == reversal_of_id)) is not None:
            raise WalletConflict("Операция уже отменена.")

    after = balance.amount + amount
    if after < 0:
        raise WalletConflict("Недостаточно валюты для списания.")
    if after > MAX_AMOUNT:
        raise WalletConflict("Операция превышает допустимый остаток.")

    statement = insert(Transaction).values(
        user_id=user_id, currency_id=currency_id, amount=amount, source=source,
        operation_key=operation_key, actor_id=actor_id, comment=comment, balance_before=balance.amount,
        balance_after=after, reversal_of_id=reversal_of_id,
    ).on_conflict_do_nothing(constraint="uq_wallet_transaction_operation").returning(Transaction)
    record = db.scalar(statement)
    if record is None:
        return replay(db.scalars(lookup).one())
    balance.amount = after
    db.flush()
    return record
