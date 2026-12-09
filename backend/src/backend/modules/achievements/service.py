from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from backend.modules.access.public_api import Department, Position, list_departments, list_positions
from backend.modules.achievements.models import Achievement, Grant, audience_tables
from backend.modules.groups.public_api import active_group_member_ids, list_groups, list_user_group_ids
from backend.modules.users.public_api import User, list_colleague_labels


def subject_options(db: Session) -> dict[str, dict[int, str]]:
    return {
        "users": list_colleague_labels(db),
        "groups": {group.id: group.name for group in list_groups(db)},
        "departments": {item.id: item.name for item in list_departments(db)},
        "positions": {item.id: item.name for item in list_positions(db)},
    }


def audience_for(db: Session, actor: User):
    subjects = {
        "users": [actor.id],
        "groups": list_user_group_ids(db, actor.id),
        "departments": select(Department.id).where(
            Department.id == actor.department_id, Department.deleted_at.is_(None),
        ),
        "positions": select(Position.id).where(
            Position.id == actor.position_id, Position.deleted_at.is_(None),
        ),
    }
    return or_(*[
        select(1).select_from(table).where(
            table.c.achievement_id == Achievement.id, table.c.subject_id.in_(subjects[kind]),
        ).exists()
        for kind, table in audience_tables.items()
    ])


def stored_audience(db: Session, achievement_id: int) -> dict[str, list[int]]:
    return {
        kind: list(db.scalars(select(table.c.subject_id).where(
            table.c.achievement_id == achievement_id,
        ).order_by(table.c.subject_id)))
        for kind, table in audience_tables.items()
    }


def save_audience(db: Session, achievement_id: int, subjects: dict[str, set[int]]) -> None:
    previous = stored_audience(db, achievement_id)
    for kind, table in audience_tables.items():
        removed = set(previous[kind]) - subjects[kind]
        added = subjects[kind] - set(previous[kind])
        if removed:
            db.execute(delete(table).where(
                table.c.achievement_id == achievement_id, table.c.subject_id.in_(removed),
            ))
        if added:
            db.execute(table.insert(), [
                {"achievement_id": achievement_id, "subject_id": subject_id} for subject_id in sorted(added)
            ])


def recipients(db: Session, subjects: dict[str, set[int]], limit: int) -> list[int]:
    matches = [
        User.id.in_(subjects["users"]),
        User.department_id.in_(subjects["departments"]),
        User.position_id.in_(subjects["positions"]),
    ]
    if subjects["groups"]:
        matches.append(User.id.in_(active_group_member_ids(subjects["groups"])))
    return list(db.scalars(select(User.id).where(
        User.is_active, User.deleted_at.is_(None), or_(*matches),
    ).order_by(User.id).limit(limit + 1)))


def active_grants(user_id: int):
    return select(Grant.id).where(
        Grant.achievement_id == Achievement.id, Grant.user_id == user_id, Grant.revoked_at.is_(None),
    )


def earned_counts(user_id: int):
    return select(
        Grant.achievement_id.label("achievement_id"),
        func.count().label("count"),
        func.max(Grant.created_at).label("received_at"),
    ).where(Grant.user_id == user_id, Grant.revoked_at.is_(None)).group_by(Grant.achievement_id).subquery()


def read_card(definition: Achievement, count: int = 0, received_at=None) -> dict:
    return {
        "id": definition.id, "title": definition.title, "description": definition.description,
        "hint": definition.hint, "image_version": definition.image_version,
        "count": count, "received_at": received_at,
    }


def read_definition(definition: Achievement) -> dict:
    return read_card(definition) | {
        "comment": definition.comment, "visibility": definition.visibility, "repeatable": definition.repeatable,
        "rule": definition.rule,
        "currency_id": definition.currency_id, "amount": str(definition.amount) if definition.amount is not None else None,
        "version": definition.version, "archived": definition.archived_at is not None,
    }
