"""Витрина, галерея, комментарии и обработка заказов."""

import sqlalchemy as sa
from alembic import op

revision = "4d82309cd61f"
down_revision = "0eb79d5fa4c2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("store_products", sa.Column("sort_position", sa.Integer()))
    op.add_column("store_products", sa.Column("extra_description", sa.String(2000), server_default="", nullable=False))
    op.add_column("store_products", sa.Column("purchase_notice", sa.String(500), server_default="", nullable=False))
    op.add_column("store_products", sa.Column("automatic", sa.Boolean(), server_default=sa.text("false"), nullable=False))
    op.alter_column("store_products", "category", server_default="")
    op.drop_index("ix_store_product_category_id", table_name="store_products")
    op.drop_index("ix_store_product_catalog", table_name="store_products")
    op.create_index("ix_store_product_sort", "store_products", [sa.text("coalesce(sort_position, id)"), "id"])
    op.create_index(
        "ix_store_product_catalog", "store_products", [sa.text("coalesce(sort_position, id)"), "id"],
        postgresql_where=sa.text("published AND stock > 0"),
    )
    op.create_table(
        "store_product_images",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("product_id", sa.Integer(), sa.ForeignKey("store_products.id", ondelete="CASCADE"), nullable=False),
        sa.Column("slot", sa.Integer(), nullable=False),
        sa.Column("mime", sa.String(20), nullable=False),
        sa.Column("content", sa.LargeBinary(), nullable=False),
        sa.CheckConstraint("slot BETWEEN 0 AND 5", name="ck_store_image_slot"),
        sa.UniqueConstraint("product_id", "slot", name="uq_store_image_slot", deferrable=True, initially="DEFERRED"),
    )
    op.add_column("store_orders", sa.Column("comment", sa.String(2000), server_default="", nullable=False))
    op.add_column("store_orders", sa.Column("purchase_notice", sa.String(500), server_default="", nullable=False))
    op.drop_constraint("ck_store_order_status", "store_orders", type_="check")
    op.execute("UPDATE store_orders SET status = 'new' WHERE status = 'paid'")
    op.alter_column("store_orders", "status", server_default="new")
    op.create_check_constraint(
        "ck_store_order_status", "store_orders", "status IN ('new', 'processing', 'fulfilled', 'cancelled')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_store_order_status", "store_orders", type_="check")
    op.execute("UPDATE store_orders SET status = 'paid' WHERE status IN ('new', 'processing')")
    op.alter_column("store_orders", "status", server_default="paid")
    op.create_check_constraint("ck_store_order_status", "store_orders", "status IN ('paid', 'fulfilled', 'cancelled')")
    op.drop_column("store_orders", "purchase_notice")
    op.drop_column("store_orders", "comment")
    op.drop_table("store_product_images")
    op.drop_index("ix_store_product_catalog", table_name="store_products")
    op.drop_index("ix_store_product_sort", table_name="store_products")
    op.create_index("ix_store_product_catalog", "store_products", ["id"], postgresql_where=sa.text("published AND stock > 0"))
    op.create_index("ix_store_product_category_id", "store_products", ["category", "id"])
    op.alter_column("store_products", "category", server_default=None)
    for column in ("automatic", "purchase_notice", "extra_description", "sort_position"):
        op.drop_column("store_products", column)
