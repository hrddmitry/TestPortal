"""Справочник игровых валют, остатки и журнал операций."""

import sqlalchemy as sa
from alembic import op

revision = "872c05739e4a"
down_revision = "1e95c0a463ef"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "wallet_currencies",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("code", sa.String(32), nullable=False, unique=True),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("description", sa.String(1000), nullable=False, server_default=""),
        sa.Column("icon_symbol", sa.String(16), nullable=False, server_default="🪙"),
        sa.Column("icon_image", sa.LargeBinary()),
        sa.Column("published", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("allow_rewards", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("allow_store", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("allow_gifts", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("show_in_toolbar", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("archived_at", sa.DateTime(timezone=True)),
    )
    op.create_table(
        "wallet_balances",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("currency_id", sa.Integer(), sa.ForeignKey("wallet_currencies.id"), primary_key=True),
        sa.Column("amount", sa.BigInteger(), nullable=False, server_default="0"),
        sa.CheckConstraint("amount >= 0", name="ck_wallet_balance_nonnegative"),
    )
    op.create_table(
        "wallet_transactions",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("currency_id", sa.Integer(), sa.ForeignKey("wallet_currencies.id"), nullable=False),
        sa.Column("actor_id", sa.Integer(), sa.ForeignKey("users.id")),
        sa.Column("reversal_of_id", sa.BigInteger(), sa.ForeignKey("wallet_transactions.id"), unique=True),
        sa.Column("amount", sa.BigInteger(), nullable=False),
        sa.Column("balance_before", sa.BigInteger(), nullable=False),
        sa.Column("balance_after", sa.BigInteger(), nullable=False),
        sa.Column("source", sa.String(40), nullable=False),
        sa.Column("operation_key", sa.String(150), nullable=False),
        sa.Column("comment", sa.String(500), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("amount <> 0", name="ck_wallet_transaction_nonzero"),
        sa.CheckConstraint("balance_before >= 0 AND balance_after >= 0 AND balance_after - balance_before = amount",
                           name="ck_wallet_transaction_balances"),
        sa.UniqueConstraint("source", "operation_key", name="uq_wallet_transaction_operation"),
    )
    op.create_index("ix_wallet_transactions_user_id_id", "wallet_transactions", ["user_id", "id"])


def downgrade() -> None:
    op.drop_table("wallet_transactions")
    op.drop_table("wallet_balances")
    op.drop_table("wallet_currencies")
