"""Каталог магазина с остатками товаров."""

import sqlalchemy as sa
from alembic import op

revision = "9e4e63b713a2"
down_revision = "71fd4bc882a0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "store_products",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("description", sa.String(2000), nullable=False),
        sa.Column("category", sa.String(80), nullable=False),
        sa.Column("currency_id", sa.Integer(), sa.ForeignKey("wallet_currencies.id"), nullable=False),
        sa.Column("price", sa.BigInteger(), nullable=False),
        sa.Column("stock", sa.Integer(), nullable=False),
        sa.Column("published", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("version", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("created_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("create_request_id", sa.Uuid(), nullable=False),
        sa.Column("create_request_hash", sa.String(64), nullable=False),
        sa.CheckConstraint("stock >= 0", name="ck_store_product_stock"),
        sa.CheckConstraint("price > 0", name="ck_store_product_price"),
        sa.UniqueConstraint("created_by_id", "create_request_id", name="uq_store_product_create"),
    )
    op.create_index("ix_store_product_catalog", "store_products", ["id"], postgresql_where=sa.text("published AND stock > 0"))
    op.create_index("ix_store_product_category_id", "store_products", ["category", "id"])


def downgrade() -> None:
    op.drop_table("store_products")
