from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.modules.access.models import Department, Position
from backend.modules.access.schemas import (
    DepartmentCreate,
    DepartmentUpdate,
    PositionCreate,
    PositionUpdate,
)


def get_department(db: Session, department_id: int) -> Department | None:
    return db.get(Department, department_id)


def get_department_by_name(db: Session, name: str) -> Department | None:
    return db.scalar(select(Department).where(Department.name == name))


def list_departments(db: Session) -> list[Department]:
    result = db.scalars(
        select(Department)
        .where(Department.deleted_at.is_(None))
        .order_by(Department.name)
    )
    return list(result)


def create_department(db: Session, data: DepartmentCreate) -> Department:
    department = Department(name=data.name, description=data.description)
    db.add(department)
    db.commit()
    db.refresh(department)
    return department


def update_department(
    db: Session,
    department: Department,
    data: DepartmentUpdate,
) -> Department:
    if data.name is not None:
        department.name = data.name
    if data.description is not None:
        department.description = data.description

    db.commit()
    db.refresh(department)
    return department


def soft_delete_department(db: Session, department: Department) -> Department:
    department.deleted_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(department)
    return department


def get_position(db: Session, position_id: int) -> Position | None:
    return db.get(Position, position_id)


def get_position_by_name(db: Session, name: str) -> Position | None:
    return db.scalar(select(Position).where(Position.name == name))


def list_positions(db: Session) -> list[Position]:
    result = db.scalars(
        select(Position)
        .where(Position.deleted_at.is_(None))
        .order_by(Position.name)
    )
    return list(result)


def create_position(db: Session, data: PositionCreate) -> Position:
    position = Position(name=data.name, description=data.description)
    db.add(position)
    db.commit()
    db.refresh(position)
    return position


def update_position(
    db: Session,
    position: Position,
    data: PositionUpdate,
) -> Position:
    if data.name is not None:
        position.name = data.name
    if data.description is not None:
        position.description = data.description

    db.commit()
    db.refresh(position)
    return position


def soft_delete_position(db: Session, position: Position) -> Position:
    position.deleted_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(position)
    return position
