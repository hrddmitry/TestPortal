from datetime import datetime
from uuid import UUID

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, LargeBinary, String, UniqueConstraint, func, text
from sqlalchemy.orm import Mapped, mapped_column

from backend.core.database import Base


class Product(Base):
    __tablename__ = "store_products"
    __table_args__ = (
        CheckConstraint("stock >= 0", name="ck_store_product_stock"),
        CheckConstraint("price > 0", name="ck_store_product_price"),
        UniqueConstraint("created_by_id", "create_request_id", name="uq_store_product_create"),
        Index("ix_store_product_catalog", text("coalesce(sort_position, id)"), "id",
              postgresql_where=text("published AND stock > 0")),
        Index("ix_store_product_sort", text("coalesce(sort_position, id)"), "id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(String(2000))
    category: Mapped[str] = mapped_column(String(80), server_default="")
    sort_position: Mapped[int | None] = mapped_column()
    extra_description: Mapped[str] = mapped_column(String(2000), server_default="")
    purchase_notice: Mapped[str] = mapped_column(String(500), server_default="")
    automatic: Mapped[bool] = mapped_column(server_default=text("false"))
    achievement_id: Mapped[int | None] = mapped_column(ForeignKey("achievements.id", name="fk_store_product_achievement"))
    currency_id: Mapped[int] = mapped_column(ForeignKey("wallet_currencies.id"))
    price: Mapped[int] = mapped_column(BigInteger)
    stock: Mapped[int] = mapped_column()
    published: Mapped[bool] = mapped_column(server_default=text("false"))
    version: Mapped[int] = mapped_column(server_default=text("1"))
    created_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    create_request_id: Mapped[UUID] = mapped_column()
    create_request_hash: Mapped[str] = mapped_column(String(64))


class ProductImage(Base):
    __tablename__ = "store_product_images"
    __table_args__ = (
        CheckConstraint("slot BETWEEN 0 AND 5", name="ck_store_image_slot"),
        UniqueConstraint("product_id", "slot", name="uq_store_image_slot", deferrable=True, initially="DEFERRED"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("store_products.id", ondelete="CASCADE"))
    slot: Mapped[int] = mapped_column()
    mime: Mapped[str] = mapped_column(String(20))
    content: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)


class Order(Base):
    __tablename__ = "store_orders"
    __table_args__ = (
        CheckConstraint("quantity > 0 AND unit_price > 0", name="ck_store_order_amount"),
        CheckConstraint("status IN ('new', 'processing', 'fulfilled', 'cancelled')", name="ck_store_order_status"),
        CheckConstraint("(status = 'cancelled') = (refund_transaction_id IS NOT NULL)", name="ck_store_order_refund"),
        UniqueConstraint("buyer_id", "request_id", name="uq_store_order_request"),
        Index("ix_store_orders_buyer_id_id", "buyer_id", "id"),
        Index("ix_store_orders_status_id", "status", "id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    buyer_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    product_id: Mapped[int] = mapped_column(ForeignKey("store_products.id"))
    product_title: Mapped[str] = mapped_column(String(160))
    quantity: Mapped[int] = mapped_column()
    currency_id: Mapped[int] = mapped_column(ForeignKey("wallet_currencies.id"))
    currency_name: Mapped[str] = mapped_column(String(80))
    unit_price: Mapped[int] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(16), server_default="new")
    comment: Mapped[str] = mapped_column(String(2000), server_default="")
    purchase_notice: Mapped[str] = mapped_column(String(500), server_default="")
    achievement_id: Mapped[int | None] = mapped_column(ForeignKey("achievements.id", name="fk_store_order_achievement"))
    payment_transaction_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("wallet_transactions.id"), unique=True)
    refund_transaction_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("wallet_transactions.id"), unique=True)
    request_id: Mapped[UUID] = mapped_column()
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    handled_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
