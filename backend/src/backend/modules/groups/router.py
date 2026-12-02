from fastapi import APIRouter, Depends, HTTPException, status
from fastapi import Request
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.modules.auth.membership import lock_access_changes, protect_membership
from backend.modules.auth.permissions import require_permission
from backend.modules.groups import crud, schemas
from backend.modules.groups.models import Group
from backend.modules.users.models import User


router = APIRouter(prefix="/api/groups", tags=["groups"])
view_groups = require_permission("permissions.manage", "groups.view")
manage_groups = require_permission("permissions.manage", "groups.manage")


def register_routes(app) -> None:
    app.include_router(router)
    app.state.profile_group_names = crud.list_user_group_names
    app.state.user_group_ids = crud.list_user_group_ids
    app.state.assignment_group_model = Group
    app.state.groups_for_directory_entries = crud.groups_for_directory_entries


def get_active_group(db: Session, group_id: int, *, for_update: bool = False) -> Group:
    group = crud.get_group(db, group_id, for_update=for_update)
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group not found")
    return group


@router.get("", response_model=list[schemas.GroupRead])
def list_groups(
    db: Session = Depends(get_db),
    current_user: User = Depends(view_groups),
) -> list[Group]:
    return crud.list_groups(db)


@router.post("", response_model=schemas.GroupRead, status_code=status.HTTP_201_CREATED)
def create_group(
    data: schemas.GroupCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_groups),
) -> Group:
    if crud.get_group_by_name(db, data.name):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Group with this name already exists",
        )
    return crud.create_group(db, data)


@router.get("/options", response_model=schemas.GroupOptions)
def list_group_options(
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_groups),
) -> schemas.GroupOptions:
    return crud.list_group_options(db)


@router.get("/{group_id}", response_model=schemas.GroupRead)
def get_group(
    group_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(view_groups),
) -> Group:
    return get_active_group(db, group_id)


@router.patch("/{group_id}", response_model=schemas.GroupRead)
def update_group(
    group_id: int,
    data: schemas.GroupUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_groups),
) -> Group:
    group = get_active_group(db, group_id, for_update=True)

    if data.name is not None:
        existing = crud.get_group_by_name(db, data.name)
        if existing and existing.id != group.id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Group with this name already exists",
            )

    return crud.update_group(db, group, data)


@router.delete("/{group_id}", response_model=schemas.GroupRead)
def delete_group(
    group_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_groups),
) -> Group:
    lock_access_changes(db)
    group = get_active_group(db, group_id, for_update=True)
    protect_membership(db, request, current_user, "groups", {group_id})
    return crud.soft_delete_group(db, group)


@router.get("/{group_id}/rules", response_model=schemas.GroupRules)
def get_group_rules(
    group_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_groups),
) -> schemas.GroupRules:
    get_active_group(db, group_id)
    return crud.get_group_rules(db, group_id)


@router.put("/{group_id}/rules", response_model=schemas.GroupRules)
def update_group_rules(
    group_id: int,
    data: schemas.GroupRules,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_groups),
) -> schemas.GroupRules:
    lock_access_changes(db)
    get_active_group(db, group_id, for_update=True)
    protect_membership(db, request, current_user, "groups", {group_id})
    try:
        crud.update_group_rules(db, group_id, data)
    except crud.InvalidGroupRules:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Some departments or positions are no longer available",
        ) from None
    return data


@router.get("/{group_id}/members", response_model=list[schemas.GroupMemberRead])
def list_group_members(
    group_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(view_groups),
) -> list[schemas.GroupMemberRead]:
    get_active_group(db, group_id)
    return crud.list_group_members(db, group_id)


@router.post("/{group_id}/members/{user_id}", response_model=list[schemas.GroupMemberRead])
def add_group_member(
    group_id: int,
    user_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_groups),
) -> list[schemas.GroupMemberRead]:
    lock_access_changes(db)
    get_active_group(db, group_id, for_update=True)
    protect_membership(db, request, current_user, "groups", {group_id})
    user = db.get(User, user_id, populate_existing=True, with_for_update=True)
    if user is None or user.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="User is inactive",
        )

    crud.add_member(db, group_id, user_id)
    return crud.list_group_members(db, group_id)


@router.delete("/{group_id}/members/{user_id}", response_model=list[schemas.GroupMemberRead])
def remove_group_member(
    group_id: int,
    user_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(manage_groups),
) -> list[schemas.GroupMemberRead]:
    lock_access_changes(db)
    get_active_group(db, group_id, for_update=True)
    protect_membership(db, request, current_user, "groups", {group_id})
    user = db.get(User, user_id, with_for_update=True)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    crud.remove_member(db, group_id, user_id)
    return crud.list_group_members(db, group_id)
