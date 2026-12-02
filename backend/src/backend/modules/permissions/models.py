from datetime import datetime
from enum import IntEnum

from sqlalchemy import CheckConstraint, Column, DateTime, ForeignKey, Integer, String, Table, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from backend.core.database import Base


class Scope(IntEnum):
    DEFAULT = 0
    CAPABILITY = 1
    ASSIGNMENT = 2


section_assignments = {
    subject: Table(
        f"section_assignments_{subject}",
        Base.metadata,
        Column("subject_id", Integer, ForeignKey(f"{subject}.id", ondelete="CASCADE"), primary_key=True),
        Column("key", String(100), primary_key=True),
        Column("value", Integer, nullable=False),
        *(
            (
                Column("scope", Integer, primary_key=True, server_default=str(Scope.ASSIGNMENT)),
                CheckConstraint(
                    "(scope = 0 AND value = 1) OR (scope = 1 AND value IN (0, 1)) OR scope = 2",
                    name="ck_section_assignments_users_scope",
                ),
            ) if subject == "users" else ()
        ),
        CheckConstraint(
            "value BETWEEN 0 AND 2 AND (value != 2 OR strpos(key, '.') = 0)",
            name=f"ck_section_assignments_{subject}_value",
        ),
        comment="Уровни доступа к разделам и дополнительные права",
    )
    for subject in ("users", "departments", "positions", "groups")
}


class Permission(Base):
    __tablename__ = "permissions"
    __table_args__ = {"comment": "Права доступа"}

    id: Mapped[int] = mapped_column(primary_key=True, comment="Идентификатор права")
    code: Mapped[str] = mapped_column(
        String(100), unique=True, index=True, comment="Машинный код права, например users.manage"
    )
    name: Mapped[str] = mapped_column(String(255), comment="Человекочитаемое название права")
    description: Mapped[str | None] = mapped_column(Text, comment="Описание права")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), comment="Когда создано право"
    )
