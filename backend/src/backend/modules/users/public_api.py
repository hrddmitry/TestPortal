from dataclasses import dataclass
from typing import Literal

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from backend.core.search import matches_text
from backend.modules.users.crud import get_user as get_colleague
from backend.modules.users.models import User

AssignmentField = Literal["department_id", "position_id"]


def colleague_full_name(person=User):
    return func.concat_ws(
        " ", func.nullif(func.trim(person.last_name), ""), func.nullif(func.trim(person.first_name), ""),
    )


def matching_colleague_ids(term: str):
    return select(User.id).where(or_(matches_text(colleague_full_name(), term), matches_text(User.email, term)))


@dataclass(frozen=True)
class ColleagueCard:
    name: str
    avatar: str | None
    department_id: int | None
    position_id: int | None


def colleague_cards(db: Session, user_ids: set[int]) -> dict[int, ColleagueCard]:
    name = func.coalesce(func.nullif(colleague_full_name(), ""), User.email)
    return {
        user_id: ColleagueCard(label, avatar, department, position)
        for user_id, label, avatar, department, position in db.execute(
            select(User.id, name, User.avatar, User.department_id, User.position_id).where(User.id.in_(user_ids)),
        )
    }


def list_colleague_labels(
    db: Session, *, active_only: bool = True, user_ids: set[int] | None = None,
) -> dict[int, str]:
    name = func.coalesce(
        func.nullif(colleague_full_name(), ""),
        User.email,
    )
    query = select(User.id, name).order_by(name, User.id)
    if active_only:
        query = query.where(User.is_active, User.deleted_at.is_(None))
    if user_ids is not None:
        query = query.where(User.id.in_(user_ids))
    return dict(db.execute(query).all())


def get_colleague_ids(db: Session, *, include_inactive: bool = False) -> list[int]:
    query = select(User.id).where(User.deleted_at.is_(None))
    if not include_inactive:
        query = query.where(User.is_active)
    return list(db.scalars(query))


@dataclass(frozen=True)
class AssignmentCandidate:
    id: int
    first_name: str | None
    last_name: str | None
    is_active: bool
    assignment_id: int | None
    position_id: int | None


class AssignmentConflict(Exception):
    pass


def list_assignment_candidates(
    db: Session, field: AssignmentField, target_id: int, *, members_only: bool = False
) -> list[AssignmentCandidate]:
    column = getattr(User, field)
    assigned = column == target_id
    eligible = assigned if members_only else or_(User.is_active, assigned)
    rows = db.execute(
        select(User.id, User.first_name, User.last_name, User.is_active, column, User.position_id)
        .where(User.deleted_at.is_(None), eligible)
        .order_by(User.last_name, User.first_name, User.email)
    )
    return [AssignmentCandidate(*row) for row in rows]


def change_assignments(
    db: Session,
    field: AssignmentField,
    target_id: int,
    additions: dict[int, int | None],
    removals: set[int],
) -> None:
    if additions.keys() & removals:
        raise AssignmentConflict
    requested_ids = additions.keys() | removals
    if not requested_ids:
        return

    users = {
        user.id: user for user in db.scalars(
            select(User).where(User.id.in_(requested_ids), User.deleted_at.is_(None))
            .order_by(User.id).with_for_update()
        )
    }
    if users.keys() != requested_ids:
        raise AssignmentConflict

    for user_id, previous_id in additions.items():
        user = users[user_id]
        if not user.is_active or getattr(user, field) not in (previous_id, target_id):
            raise AssignmentConflict
        setattr(user, field, target_id)

    for user_id in removals:
        user = users[user_id]
        if getattr(user, field) == target_id:
            setattr(user, field, None)


def clear_assignments(db: Session, field: AssignmentField, target_id: int) -> None:
    db.execute(
        update(User).where(getattr(User, field) == target_id).values({field: None})
    )
