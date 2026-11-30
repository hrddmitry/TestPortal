from datetime import datetime

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.core.database import Base
from backend.modules.users.models import User


class Department(Base):
    __tablename__ = "departments"
    __table_args__ = {"comment": "Отделы организации"}

    id: Mapped[int] = mapped_column(
        primary_key=True,
        comment="Идентификатор отдела",
    )
    name: Mapped[str] = mapped_column(
        String(255),
        unique=True,
        index=True,
        comment="Название отдела",
    )
    description: Mapped[str | None] = mapped_column(
        Text,
        comment="Описание отдела",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        comment="Когда создан отдел",
    )
    updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        onupdate=func.now(),
        comment="Когда отдел последний раз изменён",
    )
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        comment="Когда отдел мягко удалён; NULL, если активен",
    )

    users = relationship(
        User,
        backref="department",
        foreign_keys="User.department_id",
    )


class Position(Base):
    __tablename__ = "positions"
    __table_args__ = {"comment": "Должности организации"}

    id: Mapped[int] = mapped_column(
        primary_key=True,
        comment="Идентификатор должности",
    )
    name: Mapped[str] = mapped_column(
        String(255),
        unique=True,
        index=True,
        comment="Название должности",
    )
    description: Mapped[str | None] = mapped_column(
        Text,
        comment="Описание должности",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        comment="Когда создана должность",
    )
    updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        onupdate=func.now(),
        comment="Когда должность последний раз изменена",
    )
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        comment="Когда должность мягко удалена; NULL, если активна",
    )

    users = relationship(
        User,
        backref="position",
        foreign_keys="User.position_id",
    )
