from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.modules.access import crud, schemas
from backend.modules.access.models import Department, Position
from backend.modules.access.public_api import list_departments as fetch_departments, list_positions as fetch_positions
from backend.modules.auth.membership import lock_and_check_permission, protect_membership
from backend.modules.auth.permissions import require_permission
from backend.modules.users.models import User
from backend.modules.users.public_api import AssignmentConflict


router = APIRouter(prefix="/api/access", tags=["access"])
manage_directory = require_permission("settings.directory_manage")


def assignment_conflict() -> HTTPException:
    return HTTPException(status_code=409, detail="assignment_conflict")


@router.get("/departments", response_model=list[schemas.DepartmentRead])
def list_departments(
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> list[Department]:
    return fetch_departments(db)


@router.post(
    "/departments",
    response_model=schemas.DepartmentRead,
    status_code=status.HTTP_201_CREATED,
)
def create_department(
    data: schemas.DepartmentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> Department:
    if crud.get_department_by_name(db, data.name):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Department with this name already exists",
        )
    return crud.create_department(db, data)


@router.get("/departments/{department_id}", response_model=schemas.DepartmentRead)
def get_department(
    department_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> Department:
    department = crud.get_department(db, department_id)
    if department is None or department.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Department not found",
        )
    return department


@router.patch("/departments/{department_id}", response_model=schemas.DepartmentRead)
def update_department(
    department_id: int,
    data: schemas.DepartmentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> Department:
    if data.add_users or data.remove_users:
        lock_and_check_permission(db, current_user, "settings.directory_manage")
        ids = {department_id, *(value for value in data.add_users.values() if value is not None)}
        protect_membership(db, current_user, "departments", ids)
    department = crud.get_department(db, department_id, lock=True)
    if department is None or department.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Department not found",
        )

    if data.name is not None:
        existing = crud.get_department_by_name(db, data.name)
        if existing and existing.id != department.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Department with this name already exists",
            )

    try:
        return crud.update_department(db, department, data)
    except AssignmentConflict as exc:
        raise assignment_conflict() from exc


@router.get("/departments/{department_id}/candidates", response_model=list[schemas.DirectoryCandidate])
def department_candidates(
    department_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> list[schemas.DirectoryCandidate]:
    return crud.list_directory_candidates(db, get_department(department_id, db, current_user))


@router.get("/departments/{department_id}/members", response_model=list[schemas.DirectoryCandidate])
def department_members(
    department_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> list[schemas.DirectoryCandidate]:
    entry = get_department(department_id, db, current_user)
    return crud.list_directory_candidates(db, entry, members_only=True)


@router.delete("/departments/{department_id}", response_model=schemas.DepartmentRead)
def delete_department(
    department_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> Department:
    lock_and_check_permission(db, current_user, "settings.directory_manage")
    protect_membership(db, current_user, "departments", {department_id})
    department = crud.get_department(db, department_id, lock=True)
    if department is None or department.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Department not found",
        )
    return crud.soft_delete_department(db, department)


@router.get("/positions", response_model=list[schemas.PositionRead])
def list_positions(
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> list[Position]:
    return fetch_positions(db)


@router.post(
    "/positions",
    response_model=schemas.PositionRead,
    status_code=status.HTTP_201_CREATED,
)
def create_position(
    data: schemas.PositionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> Position:
    if crud.get_position_by_name(db, data.name):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Position with this name already exists",
        )
    return crud.create_position(db, data)


@router.get("/positions/{position_id}", response_model=schemas.PositionRead)
def get_position(
    position_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> Position:
    position = crud.get_position(db, position_id)
    if position is None or position.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Position not found",
        )
    return position


@router.patch("/positions/{position_id}", response_model=schemas.PositionRead)
def update_position(
    position_id: int,
    data: schemas.PositionUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> Position:
    if data.add_users or data.remove_users:
        lock_and_check_permission(db, current_user, "settings.directory_manage")
        ids = {position_id, *(value for value in data.add_users.values() if value is not None)}
        protect_membership(db, current_user, "positions", ids)
    position = crud.get_position(db, position_id, lock=True)
    if position is None or position.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Position not found",
        )

    if data.name is not None:
        existing = crud.get_position_by_name(db, data.name)
        if existing and existing.id != position.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Position with this name already exists",
            )

    try:
        return crud.update_position(db, position, data)
    except AssignmentConflict as exc:
        raise assignment_conflict() from exc


@router.get("/positions/{position_id}/candidates", response_model=list[schemas.DirectoryCandidate])
def position_candidates(
    position_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> list[schemas.DirectoryCandidate]:
    return crud.list_directory_candidates(db, get_position(position_id, db, current_user))


@router.get("/positions/{position_id}/members", response_model=list[schemas.DirectoryCandidate])
def position_members(
    position_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> list[schemas.DirectoryCandidate]:
    entry = get_position(position_id, db, current_user)
    return crud.list_directory_candidates(db, entry, members_only=True)


@router.delete("/positions/{position_id}", response_model=schemas.PositionRead)
def delete_position(
    position_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_directory),
) -> Position:
    lock_and_check_permission(db, current_user, "settings.directory_manage")
    protect_membership(db, current_user, "positions", {position_id})
    position = crud.get_position(db, position_id, lock=True)
    if position is None or position.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Position not found",
        )
    return crud.soft_delete_position(db, position)
