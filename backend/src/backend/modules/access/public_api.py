from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.modules.access.crud import list_departments, list_positions
from backend.modules.access.models import Department, Position

__all__ = ["list_departments", "list_positions", "assignment_labels"]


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
