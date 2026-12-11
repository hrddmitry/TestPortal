from datetime import date, datetime
from uuid import UUID

from sqlalchemy import (
    BigInteger, CheckConstraint, Column, Date, DateTime, ForeignKey, Index, LargeBinary, String,
    Table, UniqueConstraint, func, text,
)
from sqlalchemy.orm import Mapped, mapped_column

from backend.core.database import Base

RULES = ("birthday", "hired_month", "hired_year", "quest_completed", "quest_created", "task_completed", "task_created")


class Achievement(Base):
    __tablename__ = "achievements"
    __table_args__ = (
        CheckConstraint("visibility IN ('all', 'list', 'hidden')", name="ck_achievements_visibility"),
        CheckConstraint(
            "(rule IS NULL AND rule_since IS NULL) OR "
            "(rule IS NOT NULL AND rule_since IS NOT NULL AND rule IN "
            "(" + ", ".join(f"'{rule}'" for rule in RULES) + "))",
            name="ck_achievements_rule",
        ),
        CheckConstraint(
            "(currency_id IS NULL AND amount IS NULL) OR "
            "(currency_id IS NOT NULL AND amount IS NOT NULL AND amount > 0)",
            name="ck_achievements_reward",
        ),
        UniqueConstraint("creator_id", "request_id", name="uq_achievements_create"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(String(2000))
    hint: Mapped[str] = mapped_column(String(2000))
    comment: Mapped[str] = mapped_column(String(2000))
    image: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
    image_version: Mapped[int] = mapped_column(server_default=text("1"))
    visibility: Mapped[str] = mapped_column(String(8))
    repeatable: Mapped[bool] = mapped_column()
    rule: Mapped[str | None] = mapped_column(String(24))
    rule_since: Mapped[date | None] = mapped_column(Date)
    currency_id: Mapped[int | None] = mapped_column(ForeignKey("wallet_currencies.id"))
    amount: Mapped[int | None] = mapped_column(BigInteger)
    version: Mapped[int] = mapped_column(server_default=text("1"))
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    creator_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    request_id: Mapped[UUID] = mapped_column()
    request_hash: Mapped[str] = mapped_column(String(64))


audience_tables = {
    kind: Table(
        f"achievement_visibility_{kind}", Base.metadata,
        Column("achievement_id", ForeignKey("achievements.id", ondelete="CASCADE"), primary_key=True),
        Column("subject_id", ForeignKey(f"{target}.id", ondelete="CASCADE"), primary_key=True),
        Index(f"ix_achievement_visibility_{kind}_subject", "subject_id", "achievement_id"),
    )
    for kind, target in {
        "users": "users", "departments": "departments", "positions": "positions", "groups": "groups",
    }.items()
}


class Grant(Base):
    __tablename__ = "achievement_grants"
    __table_args__ = (
        UniqueConstraint("source", "event_key", "user_id", name="uq_achievement_grant_event"),
        Index("ix_achievement_grants_owner", "user_id", "achievement_id", "id"),
        Index("ix_achievement_grants_definition", "achievement_id", "id"),
        Index("ix_achievement_grants_pending", "user_id", "id",
              postgresql_where=text("acknowledged_at IS NULL AND revoked_at IS NULL")),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    achievement_id: Mapped[int] = mapped_column(ForeignKey("achievements.id"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    source: Mapped[str] = mapped_column(String(24))
    event_key: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    notification_text: Mapped[str] = mapped_column(String(2000))
    notification_comment: Mapped[str] = mapped_column(String(2000))
    transaction_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("wallet_transactions.id"), unique=True)


class ManualBatch(Base):
    __tablename__ = "achievement_manual_batches"

    actor_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    request_id: Mapped[UUID] = mapped_column(primary_key=True)
    request_hash: Mapped[str] = mapped_column(String(64))
    issued: Mapped[int] = mapped_column(server_default=text("0"))
    skipped: Mapped[int] = mapped_column(server_default=text("0"))


class CalendarWork(Base):
    __tablename__ = "achievement_calendar_work"

    due: Mapped[date] = mapped_column(primary_key=True)
    rule: Mapped[str] = mapped_column(String(24), primary_key=True)


class RuleEvent(Base):
    __tablename__ = "achievement_rule_events"
    __table_args__ = (
        UniqueConstraint("achievement_id", "user_id", "rule", "event_key", name="uq_achievement_rule_event"),
        Index("ix_achievement_rule_events_pending", "retry_at", "id",
              postgresql_where=text("processed_at IS NULL")),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    achievement_id: Mapped[int] = mapped_column(ForeignKey("achievements.id"))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    rule: Mapped[str] = mapped_column(String(24))
    event_key: Mapped[str] = mapped_column(String(80))
    retry_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
