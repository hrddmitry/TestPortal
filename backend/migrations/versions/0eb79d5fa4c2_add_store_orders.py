"""Заказы магазина, платежи и возвраты."""

import sqlalchemy as sa
from alembic import op

revision = "0eb79d5fa4c2"
down_revision = "9e4e63b713a2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "store_orders",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("buyer_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("product_id", sa.Integer(), sa.ForeignKey("store_products.id"), nullable=False),
        sa.Column("product_title", sa.String(160), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("currency_id", sa.Integer(), sa.ForeignKey("wallet_currencies.id"), nullable=False),
        sa.Column("currency_name", sa.String(80), nullable=False),
        sa.Column("unit_price", sa.BigInteger(), nullable=False),
        sa.Column("status", sa.String(16), server_default="paid", nullable=False),
        sa.Column("payment_transaction_id", sa.BigInteger(), sa.ForeignKey("wallet_transactions.id"),
                  nullable=False, unique=True),
        sa.Column("refund_transaction_id", sa.BigInteger(), sa.ForeignKey("wallet_transactions.id"), unique=True),
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("handled_by_id", sa.Integer(), sa.ForeignKey("users.id")),
        sa.CheckConstraint("quantity > 0 AND unit_price > 0", name="ck_store_order_amount"),
        sa.CheckConstraint("status IN ('paid', 'fulfilled', 'cancelled')", name="ck_store_order_status"),
        sa.CheckConstraint("(status = 'cancelled') = (refund_transaction_id IS NOT NULL)", name="ck_store_order_refund"),
        sa.UniqueConstraint("buyer_id", "request_id", name="uq_store_order_request"),
    )
    op.create_index("ix_store_orders_buyer_id_id", "store_orders", ["buyer_id", "id"])
    op.create_index("ix_store_orders_status_id", "store_orders", ["status", "id"])


def downgrade() -> None:
    op.drop_table("store_orders")
