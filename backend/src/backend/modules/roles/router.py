from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.modules.auth.permissions import require_permission
from backend.modules.roles import crud
from backend.modules.roles.models import Permission, Role
from backend.modules.users.models import User
from backend.modules.roles.schemas import (
    PermissionCreate,
    PermissionOverrideRead,
    PermissionOverridesUpdate,
    PermissionOverrideUpdate,
    PermissionOverrideUserRead,
    PermissionRead,
    RoleCreate,
    RoleRead,
)

router = APIRouter(prefix="/api", tags=["roles"])


def _require_user(db: Session, user_id: int, *, for_update: bool = False) -> None:
    statement = select(User.id).where(User.id == user_id, User.deleted_at.is_(None))
    if for_update:
        statement = statement.with_for_update()
    if db.scalar(statement) is None:
        raise HTTPException(status_code=404, detail="User not found")


@router.post("/roles", response_model=RoleRead, status_code=201)
def create_role(
    data: RoleCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("roles.manage")),
) -> Role:
    return crud.create_role(db, data)


@router.get("/roles", response_model=list[RoleRead])
def list_roles(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("roles.manage")),
) -> list[Role]:
    return crud.list_roles(db)


@router.post("/permissions", response_model=PermissionRead, status_code=201)
def create_permission(
    data: PermissionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("permissions.manage")),
) -> Permission:
    return crud.create_permission(db, data)


@router.get("/permissions", response_model=list[PermissionRead])
def list_permissions(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("permissions.manage")),
) -> list[Permission]:
    return crud.list_permissions(db)


@router.post("/roles/{role_id}/permissions/{permission_id}", response_model=RoleRead)
def add_permission_to_role(
    role_id: int,
    permission_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("roles.manage")),
) -> Role:
    role = crud.get_role(db, role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found")
    if role.is_default:
        raise HTTPException(status_code=409, detail="The default role cannot receive permissions")

    permission = crud.get_permission(db, permission_id)
    if permission is None:
        raise HTTPException(status_code=404, detail="Permission not found")

    if permission not in role.permissions:
        role.permissions.append(permission)
        db.commit()
        db.refresh(role)

    return role


@router.get("/users/{user_id}/role", response_model=RoleRead)
def get_user_role(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("roles.manage")),
) -> Role:
    _require_user(db, user_id)
    role = crud.get_user_role(db, user_id)
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found")
    return role


@router.post("/users/{user_id}/roles/{role_id}", response_model=RoleRead)
def assign_role_to_user(
    user_id: int,
    role_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("roles.manage")),
) -> Role:
    _require_user(db, user_id, for_update=True)

    role = crud.get_role(db, role_id)
    if role is None:
        raise HTTPException(status_code=404, detail="Role not found")

    crud.replace_user_role(db, user_id, role.id)
    db.commit()
    db.refresh(role)

    return role


@router.post("/users/{user_id}/permissions/{permission_id}", response_model=PermissionRead)
def assign_permission_to_user(
    user_id: int,
    permission_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("permissions.manage")),
) -> Permission:
    _require_user(db, user_id, for_update=True)

    permission = crud.get_permission(db, permission_id)
    if permission is None:
        raise HTTPException(status_code=404, detail="Permission not found")

    crud.apply_permission_overrides(
        db, user_id, [PermissionOverrideUpdate(permission_id=permission_id, state="allow")]
    )
    db.commit()

    return permission


@router.get("/permission-override-users", response_model=list[PermissionOverrideUserRead])
def list_permission_override_users(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("permissions.manage")),
) -> list[PermissionOverrideUserRead]:
    return crud.list_permission_override_users(db)


@router.get("/users/{user_id}/permission-overrides", response_model=list[PermissionOverrideRead])
def list_permission_overrides(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("permissions.manage")),
) -> list[PermissionOverrideRead]:
    _require_user(db, user_id)
    return crud.list_permission_overrides(db, user_id)


@router.patch("/users/{user_id}/permission-overrides", response_model=list[PermissionOverrideRead])
def update_permission_overrides(
    user_id: int,
    data: PermissionOverridesUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("permissions.manage")),
) -> list[PermissionOverrideRead]:
    _require_user(db, user_id, for_update=True)
    permission_ids = {item.permission_id for item in data.overrides}
    if permission_ids:
        existing_ids = set(db.scalars(select(Permission.id).where(Permission.id.in_(permission_ids))))
        if existing_ids != permission_ids:
            raise HTTPException(status_code=404, detail="Permission not found")

    crud.apply_permission_overrides(db, user_id, data.overrides)
    permissions = crud.list_permission_overrides(db, user_id)
    db.commit()
    return permissions
