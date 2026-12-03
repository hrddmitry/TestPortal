from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, LargeBinary, String, Text, UniqueConstraint, func, text
from sqlalchemy.orm import Mapped, mapped_column

from backend.core.database import Base


class Currency(Base):
    __tablename__ = "wallet_currencies"

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str] = mapped_column(String(80))
    description: Mapped[str] = mapped_column(String(1000), server_default="")
    icon_symbol: Mapped[str] = mapped_column(String(16), server_default="🪙")
    icon_image: Mapped[bytes | None] = mapped_column(LargeBinary)
    published: Mapped[bool] = mapped_column(server_default=text("false"))
    allow_rewards: Mapped[bool] = mapped_column(server_default=text("false"))
    allow_store: Mapped[bool] = mapped_column(server_default=text("false"))
    allow_gifts: Mapped[bool] = mapped_column(server_default=text("false"))
    show_in_toolbar: Mapped[bool] = mapped_column(server_default=text("true"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Balance(Base):
    __tablename__ = "wallet_balances"
    __table_args__ = (CheckConstraint("amount >= 0", name="ck_wallet_balance_nonnegative"),)

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    currency_id: Mapped[int] = mapped_column(ForeignKey("wallet_currencies.id"), primary_key=True)
    amount: Mapped[int] = mapped_column(BigInteger, server_default=text("0"))


class Transaction(Base):
    __tablename__ = "wallet_transactions"
    __table_args__ = (
        CheckConstraint("amount <> 0", name="ck_wallet_transaction_nonzero"),
        CheckConstraint("balance_before >= 0 AND balance_after >= 0 AND balance_after - balance_before = amount",
                        name="ck_wallet_transaction_balances"),
        UniqueConstraint("source", "operation_key", name="uq_wallet_transaction_operation"),
        Index("ix_wallet_transactions_user_id_id", "user_id", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    currency_id: Mapped[int] = mapped_column(ForeignKey("wallet_currencies.id"))
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    department_id_at_operation: Mapped[int | None] = mapped_column(
        ForeignKey("departments.id", name="fk_wallet_transaction_department")
    )
    department_name_at_operation: Mapped[str | None] = mapped_column(Text)
    position_id_at_operation: Mapped[int | None] = mapped_column(
        ForeignKey("positions.id", name="fk_wallet_transaction_position")
    )
    position_name_at_operation: Mapped[str | None] = mapped_column(Text)
    organization_context_captured: Mapped[bool] = mapped_column(server_default=text("false"))
    reversal_of_id: Mapped[int | None] = mapped_column(ForeignKey("wallet_transactions.id"), unique=True)
    amount: Mapped[int] = mapped_column(BigInteger)
    balance_before: Mapped[int] = mapped_column(BigInteger)
    balance_after: Mapped[int] = mapped_column(BigInteger)
    source: Mapped[str] = mapped_column(String(40))
    operation_key: Mapped[str] = mapped_column(String(150))
    comment: Mapped[str] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
