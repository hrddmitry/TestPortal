from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.modules.access.models import Department, Position

__all__ = ["Department", "Position", "assignment_labels", "list_departments", "list_positions"]


def list_departments(db: Session) -> list[Department]:
    return list(db.scalars(
        select(Department).where(Department.deleted_at.is_(None)).order_by(Department.name)
    ))


def list_positions(db: Session) -> list[Position]:
    return list(db.scalars(
        select(Position).where(Position.deleted_at.is_(None)).order_by(Position.name)
    ))


def assignment_labels(
    db: Session, department_ids: set[int], position_ids: set[int],
) -> tuple[dict[int, str], dict[int, str]]:
    departments = dict(db.execute(select(Department.id, Department.name).where(
        Department.id.in_(department_ids),
    )).all()) if department_ids else {}
    positions = dict(db.execute(select(Position.id, Position.name).where(
        Position.id.in_(position_ids),
    )).all()) if position_ids else {}
    return departments, positions
