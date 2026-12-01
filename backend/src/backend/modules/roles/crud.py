from sqlalchemy import select
from sqlalchemy import and_, case, delete, func
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from backend.modules.roles.models import (
    Permission,
    Role,
    role_permissions,
    user_permission_denials,
    user_permissions,
    user_roles,
)
from backend.modules.roles.schemas import (
    PermissionCreate,
    PermissionOverrideRead,
    PermissionOverrideUpdate,
    PermissionOverrideUserRead,
    RoleCreate,
)
from backend.modules.users.models import User


def create_role(db: Session, data: RoleCreate) -> Role:
    role = Role(name=data.name, description=data.description)
    db.add(role)
    db.commit()
    db.refresh(role)
    return role


def list_roles(db: Session) -> list[Role]:
    return list(db.execute(select(Role).order_by(Role.id)).scalars().all())


def get_role(db: Session, role_id: int) -> Role | None:
    return db.get(Role, role_id)


def get_user_role(db: Session, user_id: int) -> Role | None:
    return db.scalar(select(Role).join(user_roles).where(user_roles.c.user_id == user_id))


def replace_user_role(db: Session, user_id: int, role_id: int) -> None:
    db.execute(
        insert(user_roles)
        .values(user_id=user_id, role_id=role_id)
        .on_conflict_do_update(index_elements=[user_roles.c.user_id], set_={"role_id": role_id})
    )


def create_permission(db: Session, data: PermissionCreate) -> Permission:
    permission = Permission(
        code=data.code,
        name=data.name,
        description=data.description,
    )
    db.add(permission)
    db.commit()
    db.refresh(permission)
    return permission


def list_permissions(db: Session) -> list[Permission]:
    return list(db.execute(select(Permission).order_by(Permission.id)).scalars().all())


def get_permission(db: Session, permission_id: int) -> Permission | None:
    return db.get(Permission, permission_id)


def _permission_access_statement(user_id: int):
    role_allowed = (
        select(1)
        .select_from(user_roles.join(role_permissions, user_roles.c.role_id == role_permissions.c.role_id))
        .where(user_roles.c.user_id == user_id, role_permissions.c.permission_id == Permission.id)
        .exists()
    )
    override = case(
        (user_permission_denials.c.user_id.is_not(None), False),
        (user_permissions.c.user_id.is_not(None), True),
    )
    return (
        select(
            Permission,
            role_allowed.label("role_allowed"),
            override.label("override"),
            func.coalesce(override, role_allowed).label("effective"),
        )
        .outerjoin(
            user_permissions,
            and_(user_permissions.c.user_id == user_id, user_permissions.c.permission_id == Permission.id),
        )
        .outerjoin(
            user_permission_denials,
            and_(user_permission_denials.c.user_id == user_id, user_permission_denials.c.permission_id == Permission.id),
        )
    )


def has_permission(db: Session, user_id: int, code: str) -> bool:
    result = db.execute(_permission_access_statement(user_id).where(Permission.code == code)).one_or_none()
    return result is not None and result.effective


def list_effective_permissions(db: Session, user_id: int) -> list[Permission]:
    statement = _permission_access_statement(user_id)
    return list(db.scalars(statement.where(statement.selected_columns.effective)))


def list_permission_override_users(db: Session) -> list[PermissionOverrideUserRead]:
    users = db.execute(
        select(User.id, User.first_name, User.last_name, User.email)
        .where(User.deleted_at.is_(None))
        .order_by(User.last_name, User.first_name, User.email)
    )
    return [PermissionOverrideUserRead.model_validate(user) for user in users]


def list_permission_overrides(db: Session, user_id: int) -> list[PermissionOverrideRead]:
    rows = db.execute(_permission_access_statement(user_id).order_by(Permission.name, Permission.id))
    return [
        PermissionOverrideRead(
            permission_id=permission.id,
            code=permission.code,
            name=permission.name,
            description=permission.description,
            role_allowed=role_allowed,
            state="inherit" if override is None else "allow" if override else "deny",
            effective=effective,
        )
        for permission, role_allowed, override, effective in rows
    ]


def apply_permission_overrides(db: Session, user_id: int, overrides: list[PermissionOverrideUpdate]) -> None:
    for table, state in ((user_permissions, "allow"), (user_permission_denials, "deny")):
        removed = [item.permission_id for item in overrides if item.state != state]
        if removed:
            db.execute(delete(table).where(table.c.user_id == user_id, table.c.permission_id.in_(removed)))

        added = [{"user_id": user_id, "permission_id": item.permission_id} for item in overrides if item.state == state]
        if added:
            db.execute(insert(table).values(added).on_conflict_do_nothing())
