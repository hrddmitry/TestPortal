from datetime import datetime, timezone

from sqlalchemy import and_, delete, or_, select, true
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from backend.modules.access.public_api import Department, Position
from backend.modules.groups.models import Group, group_departments, group_members, group_positions
from backend.modules.groups.schemas import GroupCreate, GroupMemberRead, GroupOptions, GroupRules, GroupUpdate
from backend.modules.users.models import User


def get_group(db: Session, group_id: int, *, for_update: bool = False) -> Group | None:
    statement = select(Group).where(Group.id == group_id, Group.deleted_at.is_(None))
    if for_update:
        statement = statement.with_for_update()
    return db.scalar(statement)


def get_group_by_name(db: Session, name: str) -> Group | None:
    return db.scalar(select(Group).where(Group.name == name))


def list_groups(db: Session) -> list[Group]:
    result = db.scalars(
        select(Group).where(Group.deleted_at.is_(None)).order_by(Group.name)
    )
    return list(result)


def create_group(db: Session, data: GroupCreate) -> Group:
    group = Group(
        name=data.name,
        description=data.description,
    )
    db.add(group)
    db.commit()
    db.refresh(group)
    return group


def update_group(db: Session, group: Group, data: GroupUpdate) -> Group:
    if data.name is not None:
        group.name = data.name
    if data.description is not None:
        group.description = data.description

    db.commit()
    db.refresh(group)
    return group


def soft_delete_group(db: Session, group: Group) -> Group:
    group.deleted_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(group)
    return group


def add_member(db: Session, group_id: int, user_id: int) -> None:
    db.execute(insert(group_members).values(group_id=group_id, user_id=user_id).on_conflict_do_nothing())
    db.commit()


def remove_member(db: Session, group_id: int, user_id: int) -> None:
    db.execute(delete(group_members).where(group_members.c.group_id == group_id, group_members.c.user_id == user_id))
    db.commit()


def _membership_sources(group_id, *, include_inactive: bool = False):
    active = true() if include_inactive else User.is_active.is_(True)
    manual = select(1).where(
        group_members.c.group_id == group_id, group_members.c.user_id == User.id,
    ).correlate(User, Group).exists()
    via_department = and_(
        active,
        select(1).select_from(group_departments.join(Department)).where(
            group_departments.c.group_id == group_id,
            group_departments.c.department_id == User.department_id,
            Department.deleted_at.is_(None),
        ).correlate(User, Group).exists(),
    )
    via_position = and_(
        active,
        select(1).select_from(group_positions.join(Position)).where(
            group_positions.c.group_id == group_id,
            group_positions.c.position_id == User.position_id,
            Position.deleted_at.is_(None),
        ).correlate(User, Group).exists(),
    )
    return manual, via_department, via_position


def list_group_members(db: Session, group_id: int) -> list[GroupMemberRead]:
    manual, via_department, via_position = _membership_sources(group_id)
    rows = db.execute(
        select(
            User.id, User.email, User.first_name, User.last_name,
            manual.label("manual"), via_department.label("via_department"), via_position.label("via_position"),
        )
        .where(User.deleted_at.is_(None), or_(manual, via_department, via_position))
        .order_by(User.last_name, User.first_name, User.email)
    ).mappings()
    return [GroupMemberRead.model_validate(row) for row in rows]


def _user_group_statement(user_id: int, *, include_inactive: bool = False):
    return (
        select(Group)
        .select_from(Group)
        .join(User, User.id == user_id)
        .where(Group.deleted_at.is_(None), User.deleted_at.is_(None), or_(*_membership_sources(Group.id, include_inactive=include_inactive)))
    )


def list_user_group_names(db: Session, user_id: int) -> list[str]:
    return sorted(db.scalars(_user_group_statement(user_id).with_only_columns(Group.name)))


def list_user_group_ids(db: Session, user_id: int, *, include_inactive: bool = False) -> list[int]:
    statement = _user_group_statement(user_id, include_inactive=include_inactive)
    return list(db.scalars(statement.with_only_columns(Group.id)))


def active_group_member_ids(group_ids: set[int]):
    memberships = select(1).select_from(Group).where(
        Group.id.in_(group_ids), Group.deleted_at.is_(None), or_(*_membership_sources(Group.id)),
    ).correlate(User)
    return select(User.id).where(User.is_active, User.deleted_at.is_(None), memberships.exists())


def groups_for_directory_entries(db: Session, directory: str, ids: set[int]) -> set[int]:
    table, field = (
        (group_departments, group_departments.c.department_id)
        if directory == "departments"
        else (group_positions, group_positions.c.position_id)
    )
    return set(db.scalars(select(Group.id).join(table).where(Group.deleted_at.is_(None), field.in_(ids))))


def list_group_options(db: Session) -> GroupOptions:
    return GroupOptions(
        users=db.execute(
            select(User.id, User.email, User.first_name, User.last_name)
            .where(User.is_active.is_(True), User.deleted_at.is_(None))
            .order_by(User.last_name, User.first_name, User.email)
        ).all(),
        departments=db.execute(
            select(Department.id, Department.name).where(Department.deleted_at.is_(None)).order_by(Department.name)
        ).all(),
        positions=db.execute(
            select(Position.id, Position.name).where(Position.deleted_at.is_(None)).order_by(Position.name)
        ).all(),
    )


def get_group_rules(db: Session, group_id: int) -> GroupRules:
    return GroupRules(
        department_ids=set(db.scalars(
            select(group_departments.c.department_id).join(Department)
            .where(group_departments.c.group_id == group_id, Department.deleted_at.is_(None))
        )),
        position_ids=set(db.scalars(
            select(group_positions.c.position_id).join(Position)
            .where(group_positions.c.group_id == group_id, Position.deleted_at.is_(None))
        )),
    )


class InvalidGroupRules(Exception):
    pass


def update_group_rules(db: Session, group_id: int, rules: GroupRules) -> None:
    for model, table, column, ids in (
        (Department, group_departments, group_departments.c.department_id, rules.department_ids),
        (Position, group_positions, group_positions.c.position_id, rules.position_ids),
    ):
        if ids and set(db.scalars(
            select(model.id).where(model.deleted_at.is_(None), model.id.in_(ids))
        )) != ids:
            raise InvalidGroupRules
        db.execute(delete(table).where(table.c.group_id == group_id))
        if ids:
            db.execute(insert(table), [{"group_id": group_id, column.name: value} for value in sorted(ids)])
    db.commit()
