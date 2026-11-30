from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.modules.access.models import Department, Position
from backend.modules.access.schemas import (
    DepartmentCreate,
    DepartmentUpdate,
    DirectoryCandidate,
    PositionCreate,
    PositionUpdate,
)
from backend.modules.users.public_api import (
    AssignmentField,
    change_assignments,
    clear_assignments,
    list_assignment_candidates,
)


def get_department(db: Session, department_id: int, *, lock: bool = False) -> Department | None:
    return db.get(Department, department_id, with_for_update=lock)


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
    change_assignments(db, "department_id", department.id, data.add_users, data.remove_users)
    if data.name is not None:
        department.name = data.name
    if "description" in data.model_fields_set:
        department.description = data.description

    db.commit()
    db.refresh(department)
    return department


def soft_delete_department(db: Session, department: Department) -> Department:
    clear_assignments(db, "department_id", department.id)
    department.deleted_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(department)
    return department


def get_position(db: Session, position_id: int, *, lock: bool = False) -> Position | None:
    return db.get(Position, position_id, with_for_update=lock)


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
    change_assignments(db, "position_id", position.id, data.add_users, data.remove_users)
    if data.name is not None:
        position.name = data.name
    if "description" in data.model_fields_set:
        position.description = data.description

    db.commit()
    db.refresh(position)
    return position


def soft_delete_position(db: Session, position: Position) -> Position:
    clear_assignments(db, "position_id", position.id)
    position.deleted_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(position)
    return position


def list_directory_candidates(
    db: Session, entry: Department | Position, *, members_only: bool = False
) -> list[DirectoryCandidate]:
    field: AssignmentField = "department_id" if isinstance(entry, Department) else "position_id"
    candidates = list_assignment_candidates(db, field, entry.id, members_only=members_only)
    position_ids = {person.position_id for person in candidates if person.position_id is not None}
    positions = dict(db.execute(
        select(Position.id, Position.name)
        .where(Position.id.in_(position_ids), Position.deleted_at.is_(None))
    ).all()) if position_ids else {}
    names = positions
    if field == "department_id":
        department_ids = {person.assignment_id for person in candidates if person.assignment_id is not None}
        names = dict(db.execute(
            select(Department.id, Department.name).where(Department.id.in_(department_ids))
        ).all()) if department_ids else {}
    return [
        DirectoryCandidate(
            id=candidate.id,
            first_name=candidate.first_name,
            last_name=candidate.last_name,
            is_active=candidate.is_active,
            assignment_id=candidate.assignment_id,
            assignment_name=names.get(candidate.assignment_id) if candidate.assignment_id is not None else None,
            position_name=positions.get(candidate.position_id) if candidate.position_id is not None else None,
        )
        for candidate in candidates
    ]
