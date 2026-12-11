from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.modules.access.public_api import Department, Position
from backend.modules.auth.membership import lock_access_changes
from backend.modules.auth.permissions import require_permission
from backend.modules.auth.security import hash_password
from backend.modules.permissions.section_access import resolve_access
from backend.modules.permissions.sections import ADMIN_RIGHTS
from backend.modules.users import crud
from backend.modules.users.models import User
from backend.modules.users.schemas import (
    ColleagueProfile,
    ColleagueUpdate,
    ProtectedColleagueProfile,
    SetPasswordRequest,
    UserCreate,
    UserManagementRead,
    UserRead,
    UserSummary,
)

router = APIRouter(prefix="/api/users", tags=["users"])
view_colleagues = require_permission("colleagues.view")
manage_colleagues = require_permission("users.manage")


def can_manage_account(db: Session, actor: User, target: User) -> bool:
    if not actor.is_active or actor.deleted_at is not None:
        return False
    actor_codes = resolve_access(db, actor).codes
    if "users.manage" not in actor_codes:
        return False
    if "permissions.manage" in actor_codes:
        return True
    # Учитываем права неактивной учётной записи после её возможной активации.
    target_codes = resolve_access(db, target, include_inactive_groups=True).codes
    protected = target_codes & ADMIN_RIGHTS.keys()
    return "permissions.manage" not in target_codes and protected <= actor_codes


def editable_account(db: Session, actor: User, user_id: int) -> User:
    lock_access_changes(db)
    db.refresh(actor)
    user = crud.get_user(db, user_id, for_update=True)
    if user is None:
        raise HTTPException(404, "User not found")
    if not can_manage_account(db, actor, user):
        raise HTTPException(403, "Для изменения учётной записи администратора нужны права администратора.")
    return user


@router.get("/directory", response_model=list[UserSummary])
def list_directory(
    db: Session = Depends(get_db),
    current_user: User = Depends(view_colleagues),
):
    return db.execute(
        select(User.id, User.email, User.first_name, User.last_name)
        .where(User.is_active.is_(True), User.deleted_at.is_(None))
        .order_by(User.last_name, User.first_name, User.email)
    ).all()


@router.get("/directory/{user_id}", response_model=ColleagueProfile)
def read_colleague(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(view_colleagues),
) -> ColleagueProfile:
    user = crud.get_user(db, user_id)
    if user is None or not user.is_active:
        raise HTTPException(404, "User not found")
    return colleague_profile(db, user)


def colleague_profile(db: Session, user: User) -> ColleagueProfile:
    department = db.get(Department, user.department_id) if user.department_id is not None else None
    position = db.get(Position, user.position_id) if user.position_id is not None else None
    return ColleagueProfile(
        **UserSummary.model_validate(user).model_dump(),
        avatar=crud.get_avatar(db, user),
        location=user.location,
        about=user.about,
        hired_at=user.hired_at,
        department=department.name if department and department.deleted_at is None else None,
        position=position.name if position and position.deleted_at is None else None,
    )


@router.post("", response_model=UserRead, status_code=201)
def create_user(
    data: UserCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_colleagues),
) -> User:
    if db.scalar(select(User).where(User.email == data.email)):
        raise HTTPException(status_code=409, detail="User with this email already exists")
    return crud.create_user(db, data)


@router.get("", response_model=list[UserRead])
def list_users(
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_colleagues),
) -> list[User]:
    return crud.list_users(db)


@router.get("/{user_id}", response_model=UserManagementRead | ProtectedColleagueProfile)
def get_user(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_colleagues),
) -> UserManagementRead | ProtectedColleagueProfile:
    user = crud.get_user(db, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    if can_manage_account(db, current_user, user):
        return UserManagementRead.model_validate(user)
    return ProtectedColleagueProfile(**colleague_profile(db, user).model_dump())


@router.patch("/{user_id}", response_model=UserRead)
def update_user(
    user_id: int,
    data: ColleagueUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_colleagues),
) -> User:
    user = editable_account(db, current_user, user_id)
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(user, field, value)
    db.commit()
    db.refresh(user)
    return user


@router.put("/{user_id}/password")
def set_password(
    user_id: int,
    payload: SetPasswordRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_colleagues),
) -> dict[str, bool]:
    user = editable_account(db, current_user, user_id)
    user.password_hash = hash_password(payload.password)
    db.commit()
    return {"ok": True}
