from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    BigInteger, CheckConstraint, Column, DateTime, ForeignKey, Index, Integer,
    LargeBinary, String, Table, Uuid, func, text,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.core.database import Base


class TaskTemplate(Base):
    __tablename__ = "tasks_templates"
    __table_args__ = (
        Index(
            "uq_tasks_create_request", "created_by_id", "create_request_id", unique=True,
            postgresql_where=text("create_request_id IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(String(4000), server_default="")
    created_by_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    version: Mapped[int] = mapped_column(server_default=text("1"))
    create_request_id: Mapped[UUID | None] = mapped_column(Uuid, deferred=True)
    create_request_hash: Mapped[str | None] = mapped_column(String(64), deferred=True)
    # Сохранённые в ранней версии теги больше не участвуют в работе модуля.
    tags: Mapped[list[str]] = mapped_column(ARRAY(String(40)), server_default="{}", deferred=True)
    published: Mapped[bool] = mapped_column(server_default=text("false"))
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    deadline: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    responsible_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", name="fk_tasks_responsible"))
    all_users: Mapped[bool] = mapped_column(server_default=text("false"))
    repeatable: Mapped[bool] = mapped_column(server_default=text("false"))
    cooldown_value: Mapped[int | None]
    cooldown_unit: Mapped[str | None] = mapped_column(String(5))
    currency_id: Mapped[int | None] = mapped_column(ForeignKey("wallet_currencies.id", name="fk_tasks_currency"))
    reward_amount: Mapped[int | None] = mapped_column(BigInteger)


audience_tables = {
    kind: Table(
        f"tasks_audience_{kind}",
        Base.metadata,
        Column("task_id", ForeignKey("tasks_templates.id", ondelete="CASCADE"), primary_key=True),
        Column("subject_id", ForeignKey(f"{kind}.id", ondelete="CASCADE"), primary_key=True),
        Index(f"ix_tasks_audience_{kind}_subject", "subject_id", "task_id"),
    )
    for kind in ("users", "groups", "departments", "positions")
}

OPEN_STATUSES = ("in_progress", "in_review", "revision")
EXPIRING_STATUSES = ("in_progress", "revision")


class Attempt(Base):
    __tablename__ = "tasks_attempts"
    __table_args__ = (
        CheckConstraint(
            "status IN ('in_progress','in_review','revision','approved','failed','abandoned','expired')",
            name="ck_tasks_attempt_status",
        ),
        Index("ix_tasks_attempt_user", "user_id", "task_id", "id"),
        Index("ix_tasks_attempt_status", "status", "id"),
        Index(
            "uq_tasks_one_open_attempt", "task_id", "user_id", unique=True,
            postgresql_where=text("status IN ('in_progress','in_review','revision')"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks_templates.id"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(String(16))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    currency_id: Mapped[int | None] = mapped_column(ForeignKey("wallet_currencies.id"))
    reward_amount: Mapped[int | None] = mapped_column(BigInteger)
    wallet_transaction_id: Mapped[int | None] = mapped_column(
        ForeignKey("wallet_transactions.id"), unique=True,
    )

    events: Mapped[list["TaskEvent"]] = relationship(order_by="TaskEvent.id")


class TaskEvent(Base):
    __tablename__ = "tasks_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    attempt_id: Mapped[int] = mapped_column(ForeignKey("tasks_attempts.id"), index=True)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    kind: Mapped[str] = mapped_column(String(16))
    comment: Mapped[str] = mapped_column(String(12000), server_default="")
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    files: Mapped[list["TaskFile"]] = relationship(order_by="TaskFile.id")


class TaskFile(Base):
    __tablename__ = "tasks_files"
    __table_args__ = (
        CheckConstraint(
            "(kind = 'submission' AND event_id IS NOT NULL AND expires_at IS NOT NULL) OR "
            "(kind IN ('cover', 'material') AND event_id IS NULL AND expires_at IS NULL)",
            name="ck_tasks_file_kind",
        ),
        Index("uq_tasks_cover", "task_id", unique=True, postgresql_where=text("kind = 'cover'")),
        Index("ix_tasks_file_expiry", "expires_at", postgresql_where=text("content IS NOT NULL")),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks_templates.id"), index=True)
    event_id: Mapped[int | None] = mapped_column(ForeignKey("tasks_events.id"), index=True)
    kind: Mapped[str] = mapped_column(String(12))
    name: Mapped[str] = mapped_column(String(255))
    size: Mapped[int] = mapped_column(Integer)
    mime: Mapped[str] = mapped_column(String(40))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    content: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)
