from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.modules.access.models import Department, Position
from backend.modules.auth.membership import lock_access_changes
from backend.modules.auth.permissions import require_permission
from backend.modules.permissions.models import Permission, Scope, section_assignments
from backend.modules.permissions.sections import BUILTIN_RIGHTS, SECTIONS, SECTIONS_BY_KEY, extra_section
from backend.modules.users.models import User

router = APIRouter(prefix="/api/access-assignments", tags=["access assignments"])
Subject = Literal["departments", "groups", "positions", "users"]
State = Literal["inherit", "deny", "view", "manage", "allow"]
PreviewState = Literal["inherit", "deny", "view", "manage", "allow", "mixed"]
VALUES = {"deny": 0, "view": 1, "manage": 2, "allow": 1}


class TargetSelection(BaseModel):
    targets: dict[Subject, set[int]]


class AssignmentUpdate(TargetSelection):
    changes: dict[str, State] = Field(min_length=1)


class Option(BaseModel):
    id: int
    name: str


class ExtraRight(BaseModel):
    code: str
    name: str


class SectionRead(BaseModel):
    key: str
    name: str
    rights: list[ExtraRight]


class Catalog(BaseModel):
    subjects: dict[Subject, list[Option]]
    sections: list[SectionRead]


def _subject_models(request: Request):
    models = {"departments": Department, "positions": Position, "users": User}
    if group_model := getattr(request.app.state, "assignment_group_model", None):
        models["groups"] = group_model
    return models


def _targets(
    db: Session, request: Request, selection: TargetSelection, *, lock: bool = False
) -> tuple[Subject, set[int]]:
    models = _subject_models(request)
    targets = [(subject, ids) for subject, ids in selection.targets.items() if ids]
    if not targets:
        raise HTTPException(422, "Отметьте хотя бы одну строку в списке.")
    if len(targets) > 1:
        raise HTTPException(422, "Выбирайте пользователей, отделы, группы и должности отдельными пакетами.")
    subject, ids = targets[0]
    model = models.get(subject)
    if model is None:
        raise HTTPException(409, "Выбранный тип назначения недоступен.")
    statement = select(model.id).where(model.deleted_at.is_(None), model.id.in_(ids)).order_by(model.id)
    if lock:
        statement = statement.with_for_update()
    if set(db.scalars(statement)) != ids:
        raise HTTPException(409, "Список изменился. Обновите страницу и повторите выбор.")
    return subject, ids


@router.get("", response_model=Catalog)
def catalog(
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("permissions.manage")),
) -> Catalog:
    subjects = {}
    for subject, model in _subject_models(request).items():
        if subject == "users":
            users = db.execute(select(User.id, User.first_name, User.last_name, User.email)
                               .where(User.deleted_at.is_(None)).order_by(User.last_name, User.first_name, User.email))
            options = []
            for user_id, first, last, email in users:
                name = " ".join(filter(None, (last, first)))
                options.append(Option(id=user_id, name=f"{name} - {email}" if name else email))
        else:
            rows = db.execute(select(model.id, model.name).where(model.deleted_at.is_(None)).order_by(model.name))
            options = [Option(id=target_id, name=name) for target_id, name in rows]
        subjects[subject] = options

    extras = {section.key: [] for section in SECTIONS}
    rights = dict(db.execute(select(Permission.code, Permission.name)).all()) | BUILTIN_RIGHTS
    for code, name in sorted(rights.items(), key=lambda item: (item[1], item[0])):
        if section_key := extra_section(code):
            extras[section_key].append(ExtraRight(code=code, name=name))

    return Catalog(subjects=subjects, sections=[
        SectionRead(key=section.key, name=section.name, rights=extras[section.key]) for section in SECTIONS
    ])


def _preview(db: Session, subject: Subject, ids: set[int]) -> dict[str, PreviewState]:
    values: dict[str, set[int]] = {}
    counts: dict[str, int] = {}
    table = section_assignments[subject]
    statement = select(table.c.subject_id, table.c.key, table.c.value).where(table.c.subject_id.in_(ids))
    if subject == "users":
        rows = db.execute(statement.add_columns(table.c.scope)
                          .where(table.c.scope != Scope.DEFAULT).order_by(table.c.scope))
        visible = {(user_id, key): value for user_id, key, value, scope in rows
                   if scope == Scope.ASSIGNMENT or extra_section(key)}
    else:
        visible = {(subject_id, key): value for subject_id, key, value in db.execute(statement)}
    for (_, key), value in visible.items():
        values.setdefault(key, set()).add(value)
        counts[key] = counts.get(key, 0) + 1

    result: dict[str, PreviewState] = {}
    for key, states in values.items():
        if len(states) != 1 or counts[key] != len(ids):
            result[key] = "mixed"
        else:
            result[key] = {0: "deny", 1: "allow" if "." in key else "view", 2: "manage"}[next(iter(states))]
    return result


@router.post("/preview", response_model=dict[str, PreviewState])
def preview(
    request: Request,
    data: TargetSelection,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("permissions.manage")),
):
    return _preview(db, *_targets(db, request, data))


@router.patch("", response_model=dict[str, PreviewState])
def update_assignments(
    request: Request,
    data: AssignmentUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("permissions.manage")),
):
    extra_codes = {key for key in data.changes if extra_section(key)}
    registered = set(db.scalars(select(Permission.code).where(Permission.code.in_(extra_codes)))) if extra_codes else set()
    registered.update(BUILTIN_RIGHTS)
    for key, state in data.changes.items():
        valid = (
            key in SECTIONS_BY_KEY and state in {"inherit", "deny", "view", "manage"}
            or key in registered and state in {"inherit", "deny", "allow"}
        )
        if not valid:
            raise HTTPException(422, "Неизвестный раздел, право или уровень доступа.")

    lock_access_changes(db)
    subject, ids = _targets(db, request, data, lock=True)
    table = section_assignments[subject]
    inherited = [key for key, state in data.changes.items() if state == "inherit"]
    selected = table.c.subject_id.in_(ids)
    assignment_filter = [selected]
    if subject == "users":
        assignment_filter.append(table.c.scope == Scope.ASSIGNMENT)
        if extra_codes:
            db.execute(delete(table).where(
                selected, table.c.scope == Scope.CAPABILITY, table.c.key.in_(extra_codes)
            ))
    if inherited:
        db.execute(delete(table).where(*assignment_filter, table.c.key.in_(inherited)))
    rows = [
        {"subject_id": subject_id, "key": key, "value": VALUES[state]}
        for subject_id in sorted(ids)
        for key, state in data.changes.items()
        if state != "inherit"
    ]
    if rows:
        statement = insert(table)
        db.execute(statement.on_conflict_do_update(
            index_elements=list(table.primary_key.columns), set_={"value": statement.excluded.value}
        ), rows)
    result = _preview(db, subject, ids)
    db.commit()
    return result
