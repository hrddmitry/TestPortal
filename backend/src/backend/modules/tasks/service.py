from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.orm import Session, selectinload

from backend.modules.access.public_api import list_departments, list_positions
from backend.modules.groups.public_api import list_groups, list_user_group_ids
from backend.modules.tasks.files import MAX_FILES_BYTES, TaskForm, UploadedFile, can_preview
from backend.modules.tasks.models import (
    EXPIRING_STATUSES, OPEN_STATUSES, Attempt, TaskEvent, TaskFile, TaskTemplate, audience_tables,
)
from backend.modules.tasks.schemas import TaskInput, TemplateRead
from backend.modules.users.public_api import User, list_colleague_labels
from backend.modules.wallet.public_api import available_currencies, currency_icons, currency_labels

ATTACHMENT_RETENTION = timedelta(days=60)


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def task_query(task_id: int):
    return select(TaskTemplate).where(TaskTemplate.id == task_id)


def get_task(db: Session, task_id: int, *, lock: bool = False) -> TaskTemplate:
    query = task_query(task_id)
    task = db.scalar(query.with_for_update() if lock else query)
    if task is None:
        raise HTTPException(404, "Задание не найдено.")
    return task


def is_expired(task: TaskTemplate, now: datetime) -> bool:
    return task.deadline is not None and task.deadline <= now


def is_published(task: TaskTemplate) -> bool:
    return task.archived_at is None and task.published


def audience_condition(db: Session, actor: User):
    subjects = {
        "users": [actor.id],
        "groups": list_user_group_ids(db, actor.id),
        "departments": [actor.department_id] if actor.department_id else [],
        "positions": [actor.position_id] if actor.position_id else [],
    }
    return or_(TaskTemplate.all_users, *[
        select(1).select_from(table).where(
            table.c.task_id == TaskTemplate.id, table.c.subject_id.in_(subjects[kind]),
        ).exists()
        for kind, table in audience_tables.items() if subjects[kind]
    ])


def eligible(db: Session, task_id: int, actor: User) -> bool:
    return db.scalar(select(TaskTemplate.id).where(TaskTemplate.id == task_id, audience_condition(db, actor))) is not None


def audience_options(db: Session) -> dict[str, dict[int, str]]:
    return {
        "users": list_colleague_labels(db),
        "groups": {group.id: group.name for group in list_groups(db)},
        "departments": {entry.id: entry.name for entry in list_departments(db)},
        "positions": {entry.id: entry.name for entry in list_positions(db)},
    }


def stored_audience(db: Session, task_id: int) -> dict[str, list[int]]:
    return {
        kind: list(db.scalars(select(table.c.subject_id).where(table.c.task_id == task_id).order_by(table.c.subject_id)))
        for kind, table in audience_tables.items()
    }


def store_file(db: Session, task_id: int, kind: str, upload: UploadedFile, event: TaskEvent | None = None) -> None:
    db.add(TaskFile(
        task_id=task_id, kind=kind, name=upload.name, mime=upload.mime, size=len(upload.content),
        content=upload.content, event_id=event.id if event else None,
        expires_at=event.occurred_at + ATTACHMENT_RETENTION if event else None,
    ))


def file_metadata(file: TaskFile, now: datetime) -> dict:
    return {
        "id": file.id, "name": file.name, "size": file.size,
        "expires_at": file.expires_at,
        "preview": can_preview(file.name),
        "expired": file.expires_at is not None and file.expires_at <= now,
    }


def serialize_tasks(db: Session, tasks: list[TaskTemplate], *, attempts: list[Attempt | None] | None = None,
                    include_unavailable_reward: bool = False) -> list[dict]:
    if not tasks:
        return []
    covers = dict(db.execute(
        select(TaskFile.task_id, TaskFile.id).where(TaskFile.kind == "cover", TaskFile.task_id.in_([task.id for task in tasks])),
    ).all())
    rewards = tasks if attempts is None else [
        attempt if attempt is not None else task for task, attempt in zip(tasks, attempts, strict=True)
    ]
    names = currency_labels(db, {reward.currency_id for reward in rewards if reward.currency_id is not None})
    now = now_utc()
    return [
        TemplateRead.model_validate(task).model_dump() | {
            "published": task.published, "archived_at": task.archived_at, "deadline": task.deadline,
            "created_at": task.created_at, "responsible_id": task.responsible_id, "all_users": task.all_users,
            "repeatable": task.repeatable, "cooldown_value": task.cooldown_value, "cooldown_unit": task.cooldown_unit,
            "reward": {
                "currency_id": reward.currency_id, "name": names.get(reward.currency_id), "amount": str(reward.reward_amount),
            } if reward.currency_id is not None and (include_unavailable_reward or reward.currency_id in names) else None,
            "cover_id": covers.get(task.id), "expired": is_expired(task, now),
        }
        for task, reward in zip(tasks, rewards, strict=True)
    ]


def reward_icons(db: Session, items: list[dict]) -> dict[int, str]:
    return currency_icons(db, {item["reward"]["currency_id"] for item in items if item["reward"]})


def task_detail(db: Session, task: TaskTemplate, *, attempt: Attempt | None = None,
                include_unavailable_reward: bool = False) -> dict:
    materials = db.scalars(
        select(TaskFile).where(TaskFile.task_id == task.id, TaskFile.kind == "material").order_by(TaskFile.id),
    )
    now = now_utc()
    item, = serialize_tasks(db, [task], attempts=[attempt], include_unavailable_reward=include_unavailable_reward)
    return item | {
        "materials": [file_metadata(file, now) for file in materials],
        "currency_icons": reward_icons(db, [item]),
    }


def save_task(
    db: Session, values: TaskInput, form: TaskForm, actor_id: int, task: TaskTemplate | None = None,
    *, wallet_enabled: bool,
) -> TaskTemplate:
    previous_audience = stored_audience(db, task.id) if task else {}
    options = audience_options(db)
    for kind, ids in values.audience.model_dump().items():
        if ids - options[kind].keys() - set(previous_audience.get(kind, [])):
            raise HTTPException(422, "В списке участников есть недоступные записи.")
    if values.responsible_id is not None and values.responsible_id not in options["users"] and (
        task is None or values.responsible_id != task.responsible_id
    ):
        raise HTTPException(422, "Ответственный должен быть активным сотрудником.")
    if values.currency_id is not None:
        previous_reward = (task.currency_id, task.reward_amount) if task else (None, None)
        if previous_reward != (values.currency_id, values.reward_amount) and (
            not wallet_enabled or values.currency_id not in {item.id for item in available_currencies(db, "reward")}
        ):
            raise HTTPException(422, "Эта валюта недоступна для наград.")

    fields = values.model_dump(exclude={"version", "audience", "remove_cover", "remove_materials"})
    now = now_utc()
    if task is None:
        task = TaskTemplate(**fields, created_by_id=actor_id)
        db.add(task)
        db.flush()
    else:
        if task.archived_at is not None or task.version != values.version:
            raise HTTPException(409, "Задание изменено или в архиве. Откройте свежую версию.")
        expire_attempts(db, task, now)
        for field, value in fields.items():
            setattr(task, field, value)
        task.version += 1
        expire_attempts(db, task, now)

    for kind, table in audience_tables.items():
        previous = set(previous_audience.get(kind, []))
        current = getattr(values.audience, kind)
        if previous - current:
            db.execute(delete(table).where(table.c.task_id == task.id, table.c.subject_id.in_(previous - current)))
        if current - previous:
            db.execute(table.insert(), [{"task_id": task.id, "subject_id": subject_id} for subject_id in sorted(current - previous)])

    if values.remove_cover or form.cover:
        db.execute(delete(TaskFile).where(TaskFile.task_id == task.id, TaskFile.kind == "cover"))
    if form.cover:
        store_file(db, task.id, "cover", form.cover)
    if values.remove_materials:
        db.execute(delete(TaskFile).where(
            TaskFile.task_id == task.id, TaskFile.kind == "material", TaskFile.id.in_(values.remove_materials),
        ))
    if form.files:
        existing_size = db.scalar(select(func.coalesce(func.sum(TaskFile.size), 0)).where(
            TaskFile.task_id == task.id, TaskFile.kind == "material",
        ))
        if existing_size + sum(len(file.content) for file in form.files) > MAX_FILES_BYTES:
            raise HTTPException(413, "К заданию можно приложить материалы общим весом до 50 МБ.")
        for file in form.files:
            store_file(db, task.id, "material", file)
    return task


def add_event(db: Session, attempt: Attempt, kind: str, now: datetime, actor_id: int | None, comment: str = "") -> TaskEvent:
    event = TaskEvent(attempt_id=attempt.id, kind=kind, occurred_at=now, actor_id=actor_id, comment=comment)
    db.add(event)
    return event


def transition(db: Session, attempt: Attempt, next_status: str, now: datetime, actor_id: int | None, comment: str = "") -> TaskEvent:
    attempt.status = next_status
    attempt.changed_at = now
    kind = "submitted" if next_status == "in_review" else next_status
    return add_event(db, attempt, kind, now, actor_id, comment)


def expire_attempts(db: Session, task: TaskTemplate, now: datetime, *, limit: int | None = None) -> int:
    if not is_expired(task, now):
        return 0
    query = update(Attempt).where(Attempt.task_id == task.id, Attempt.status.in_(EXPIRING_STATUSES))
    if limit is not None:
        page = select(Attempt.id).where(Attempt.task_id == task.id, Attempt.status.in_(EXPIRING_STATUSES))
        query = query.where(Attempt.id.in_(page.order_by(Attempt.id).limit(limit)))
    expired = db.execute(query.values(
        status="expired", changed_at=func.greatest(task.deadline, Attempt.changed_at),
    ).returning(Attempt.id, Attempt.changed_at)).all()
    db.add_all([
        TaskEvent(attempt_id=attempt_id, kind="expired", occurred_at=changed_at, actor_id=None)
        for attempt_id, changed_at in expired
    ])
    return len(expired)


def cleanup_batch(db: Session, limit: int = 100) -> dict[str, int]:
    now = now_utc()
    due = select(TaskTemplate).where(
        TaskTemplate.deadline <= now, select(1).where(
            Attempt.task_id == TaskTemplate.id, Attempt.status.in_(EXPIRING_STATUSES),
        ).exists(),
    ).order_by(TaskTemplate.id).limit(1).with_for_update(skip_locked=True)
    task = db.scalar(due)
    expired = expire_attempts(db, task, now, limit=limit) if task is not None else 0
    files = select(TaskFile.id).where(
        TaskFile.expires_at <= now, TaskFile.content.is_not(None),
    ).order_by(TaskFile.id).limit(limit).with_for_update(skip_locked=True)
    purged = db.execute(update(TaskFile).where(TaskFile.id.in_(files)).values(content=None)).rowcount
    return {"expired_attempts": expired, "purged_files": purged}


def get_attempt(db: Session, attempt_id: int, task_id: int) -> Attempt:
    attempt = db.scalar(select(Attempt).where(Attempt.id == attempt_id, Attempt.task_id == task_id))
    if attempt is None:
        raise HTTPException(404, "Попытка не найдена.")
    return attempt


def active_attempt(db: Session, task_id: int, user_id: int) -> Attempt | None:
    return db.scalar(select(Attempt).where(Attempt.task_id == task_id, Attempt.user_id == user_id, Attempt.status.in_(OPEN_STATUSES)))


def latest_attempt(db: Session, task_id: int, user_id: int) -> Attempt | None:
    return db.scalar(select(Attempt).where(
        Attempt.task_id == task_id, Attempt.user_id == user_id,
    ).order_by(Attempt.id.desc()).limit(1))


def last_approval(db: Session, task_id: int, user_id: int) -> datetime | None:
    return db.scalar(select(Attempt.approved_at).where(
        Attempt.task_id == task_id, Attempt.user_id == user_id, Attempt.approved_at.is_not(None),
    ).order_by(Attempt.approved_at.desc()).limit(1))


def retry_at(task: TaskTemplate, approved_at: datetime | None) -> datetime | None:
    if approved_at is None or not task.repeatable or task.cooldown_value is None:
        return None
    hours = task.cooldown_value * (24 if task.cooldown_unit == "days" else 1)
    return approved_at + timedelta(hours=hours)


def own_state(task: TaskTemplate, attempt: Attempt | None, approved_at: datetime | None, now: datetime, can_start: bool) -> dict:
    next_at = retry_at(task, approved_at)
    if attempt and attempt.status in OPEN_STATUSES and (
        attempt.status == "in_review" or not is_expired(task, now)
    ):
        status = attempt.status
    elif is_expired(task, now) or not is_published(task) or not can_start:
        status = attempt.status if attempt and attempt.status in ("approved", "failed") else "inactive"
    elif approved_at and not task.repeatable:
        status = "approved"
    elif next_at and next_at > now:
        status = "cooldown"
    else:
        return {
            "status": "failed" if attempt and attempt.status == "failed" else "available",
            "can_start": True, "next_at": None, "attempt_id": None,
        }
    return {
        "status": status, "can_start": False, "next_at": next_at,
        "attempt_id": attempt.id if attempt and status in OPEN_STATUSES else None,
    }


def attempt_history(
    db: Session, task: TaskTemplate, user_id: int, *, before: int | None = None, limit: int | None = None,
) -> list[dict]:
    query = select(Attempt).where(Attempt.task_id == task.id, Attempt.user_id == user_id)
    if before is not None:
        query = query.where(Attempt.id < before)
    query = query.options(selectinload(Attempt.events).selectinload(TaskEvent.files)).order_by(Attempt.id.desc()).limit(limit)
    now = now_utc()
    return [serialize_attempt(attempt, now, deadline=task.deadline) for attempt in db.scalars(query)]


def serialize_attempt(attempt: Attempt, now: datetime, *, deadline: datetime | None = None) -> dict:
    events = [{
        "id": event.id, "kind": event.kind, "comment": event.comment, "occurred_at": event.occurred_at,
        "actor_id": event.actor_id, "files": [file_metadata(file, now) for file in event.files],
    } for event in attempt.events]
    status, changed_at = attempt.status, attempt.changed_at
    if deadline is not None and deadline <= now and status in EXPIRING_STATUSES:
        status, changed_at = "expired", max(deadline, changed_at)
        # Показываем истечение срока до того, как плановая задача запишет событие.
        events.append({
            "id": -attempt.id, "kind": status, "comment": "", "occurred_at": changed_at,
            "actor_id": None, "files": [],
        })
    return {
        "id": attempt.id, "user_id": attempt.user_id, "status": status, "started_at": attempt.started_at,
        "changed_at": changed_at, "wallet_transaction_id": attempt.wallet_transaction_id, "events": events,
    }


def owned_task_rows(
    db: Session, actor: User, *, before: int | None = None, limit: int | None = None,
) -> list[dict]:
    now = now_utc()
    audience = audience_condition(db, actor)
    attempts = select(1).where(Attempt.task_id == TaskTemplate.id, Attempt.user_id == actor.id)
    latest_status = select(Attempt.status).where(
        Attempt.task_id == TaskTemplate.id, Attempt.user_id == actor.id,
    ).order_by(Attempt.id.desc()).limit(1).scalar_subquery()
    query = select(TaskTemplate).where(
        TaskTemplate.published, TaskTemplate.archived_at.is_(None),
        or_(
            and_(or_(TaskTemplate.deadline.is_(None), TaskTemplate.deadline > now), or_(
                audience, attempts.where(Attempt.status.in_(EXPIRING_STATUSES)).exists(),
            )),
            latest_status.in_(("in_review", "approved", "failed")),
        ),
    )
    if before is not None:
        query = query.where(TaskTemplate.id < before)
    tasks = list(db.scalars(query.order_by(TaskTemplate.id.desc()).limit(limit)))
    if not tasks:
        return []
    ids = [task.id for task in tasks]
    eligible_ids = set(db.scalars(select(TaskTemplate.id).where(TaskTemplate.id.in_(ids), audience)))
    latest_ids = select(func.max(Attempt.id)).where(
        Attempt.task_id.in_(ids), Attempt.user_id == actor.id,
    ).group_by(Attempt.task_id)
    latest = {attempt.task_id: attempt for attempt in db.scalars(select(Attempt).where(Attempt.id.in_(latest_ids)))}
    approvals = dict(db.execute(select(Attempt.task_id, func.max(Attempt.approved_at)).where(
        Attempt.task_id.in_(ids), Attempt.user_id == actor.id, Attempt.approved_at.is_not(None),
    ).group_by(Attempt.task_id)).all())
    states = [own_state(task, latest.get(task.id), approvals.get(task.id), now, task.id in eligible_ids)
              for task in tasks]
    attempts = [latest[task.id] if state["attempt_id"] is not None else None
                for task, state in zip(tasks, states, strict=True)]
    rows = serialize_tasks(db, tasks, attempts=attempts)
    return [row | {"mine": state} for row, state in zip(rows, states, strict=True)]
