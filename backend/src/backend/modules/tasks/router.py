from datetime import date
from hashlib import blake2b, sha256
import logging
from secrets import compare_digest
from time import monotonic
from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, ValidationError
from sqlalchemy import func, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from backend.config import settings
from backend.core.database import get_db
from backend.core.search import matches_text
from backend.core.xlsx import report_timezone, xlsx_download
from backend.modules.achievements.public_api import deliver_rule_events, record_rule_event
from backend.modules.auth.permissions import require_permission
from backend.modules.permissions.section_access import resolve_access
from backend.modules.tasks import service
from backend.modules.tasks.files import TaskForm, parse_form, preview_mime
from backend.modules.tasks.models import EXPIRING_STATUSES, Attempt, TaskEvent, TaskFile, TaskTemplate
from backend.modules.tasks.report import history_xlsx
from backend.modules.tasks.schemas import LongText, ReviewInput, TaskInput, TemplateInput, TemplateRead, TemplateUpdate
from backend.modules.users.public_api import User, colleague_full_name, list_colleague_labels
from backend.modules.wallet.public_api import WalletConflict, available_currency_options, record_transaction

router = APIRouter(prefix="/api/tasks", tags=["tasks"])
logger = logging.getLogger(__name__)
Db = Annotated[Session, Depends(get_db)]
Viewer = Annotated[User, Depends(require_permission("tasks.view"))]
Manager = Annotated[User, Depends(require_permission("tasks.manage"))]
Form = Annotated[TaskForm, Depends(parse_form)]
PathId = Annotated[int, Path(ge=1, le=2_147_483_647)]
Cursor = Annotated[int | None, Query(ge=1, le=2_147_483_647)]
PageLimit = Annotated[int | None, Query(ge=1, le=100)]
Offset = Annotated[int, Query(ge=0, le=2_147_483_647)]


class ArchiveInput(BaseModel):
    archived: bool


class SubmissionInput(BaseModel):
    text: LongText = ""


def parse_data(model, form: TaskForm):
    try:
        return model.model_validate_json(form.data)
    except ValidationError as exc:
        raise HTTPException(422, [
            {"loc": error["loc"], "msg": error["msg"]} for error in exc.errors()
        ]) from exc


def wallet_enabled(request: Request) -> bool:
    return request.app.state.optional_modules.get("wallet") == "enabled"


def achievement_event(request: Request, db: Session, rule: str, user_id: int, event_id: int) -> list[int]:
    if request.app.state.optional_modules.get("achievements") != "enabled":
        return []
    return record_rule_event(db, rule=rule, user_id=user_id, event_key=str(event_id))


def deliver_achievements(request: Request, db: Session, events: list[int]) -> None:
    try:
        deliver_rule_events(db, events, wallet_enabled=wallet_enabled(request))
    except SQLAlchemyError:
        db.rollback()
        logger.exception("Автоматическую выдачу продолжит плановое обслуживание.")


def page(rows: list[dict], limit: int | None, *, offset: int | None = None):
    if limit is None:
        return rows
    next_page = None
    if len(rows) > limit:
        next_page = rows[limit - 1]["id"] if offset is None else offset + limit
    return {"items": rows[:limit], "next": next_page}


def task_page(db: Session, rows: list[dict], limit: int | None):
    if limit is None:
        return rows
    result = page(rows, limit)
    return result | {"currency_icons": service.reward_icons(db, result["items"])}


def review_scope(db: Session, actor: User):
    codes = resolve_access(db, actor).codes
    if "tasks.manage" in codes:
        return None
    if "tasks.review" in codes:
        return TaskTemplate.responsible_id == actor.id
    raise HTTPException(403, "Нет доступа к проверке заданий.")


def can_review_task(db: Session, actor: User, task: TaskTemplate) -> bool:
    codes = resolve_access(db, actor).codes
    return "tasks.manage" in codes or ("tasks.review" in codes and task.responsible_id == actor.id)


def require_review(db: Session, actor: User, task: TaskTemplate) -> None:
    if not can_review_task(db, actor, task):
        raise HTTPException(403, "Нет доступа к проверке этого задания.")


def require_owned_attempt(db: Session, actor: User, task: TaskTemplate, attempt_id: int) -> Attempt:
    attempt = service.get_attempt(db, attempt_id, task.id)
    if attempt.user_id != actor.id:
        raise HTTPException(404, "Попытка не найдена.")
    return attempt


def require_own_task(db: Session, actor: User, task: TaskTemplate) -> bool:
    eligible = service.eligible(db, task.id, actor)
    if eligible and service.is_published(task) and not service.is_expired(task, service.now_utc()):
        return True
    if db.scalar(select(Attempt.id).where(Attempt.task_id == task.id, Attempt.user_id == actor.id).limit(1)) is None:
        raise HTTPException(404, "Задание недоступно.")
    return eligible


@router.get("/templates", response_model=list[TemplateRead])
def list_templates(db: Db, actor: Manager):
    return list(db.scalars(select(TaskTemplate).order_by(TaskTemplate.id.desc())))


@router.post("/templates", response_model=TemplateRead, status_code=201)
def create_template(data: TemplateInput, db: Db, actor: Manager):
    task = TaskTemplate(**data.model_dump(), created_by_id=actor.id)
    db.add(task)
    db.flush()
    result = TemplateRead.model_validate(task)
    db.commit()
    return result


@router.put("/templates/{task_id}", response_model=TemplateRead)
def update_template(task_id: PathId, data: TemplateUpdate, db: Db, actor: Manager):
    task = service.get_task(db, task_id, lock=True)
    if task.version != data.version or task.archived_at is not None:
        raise HTTPException(409, "Задание изменено или в архиве. Откройте свежую версию.")
    task.title = data.title
    task.description = data.description
    task.version += 1
    result = TemplateRead.model_validate(task)
    db.commit()
    return result


@router.get("/manage/options")
def edit_options(db: Db, actor: Manager, request: Request):
    options = service.audience_options(db)
    has_wallet = wallet_enabled(request)
    currencies = available_currency_options(db, "reward") if has_wallet else []
    return options | {
        "wallet_enabled": has_wallet,
        "currencies": currencies,
    }


@router.get("/manage")
def management_list(
    db: Db, actor: Manager, archived: bool = False, before: Cursor = None, limit: PageLimit = None,
    q: Annotated[str, Query(max_length=150)] = "",
):
    condition = TaskTemplate.archived_at.is_not(None) if archived else TaskTemplate.archived_at.is_(None)
    query = select(TaskTemplate).where(condition)
    if before is not None:
        query = query.where(TaskTemplate.id < before)
    if q.strip():
        query = query.where(matches_text(TaskTemplate.title, q.strip()))
    tasks = list(db.scalars(query.order_by(TaskTemplate.id.desc()).limit(limit + 1 if limit is not None else None)))
    return task_page(db, service.serialize_tasks(db, tasks), limit)


@router.get("/manage/{task_id}")
def management_detail(task_id: PathId, db: Db, actor: Manager):
    task = service.get_task(db, task_id)
    return service.task_detail(db, task, include_unavailable_reward=True) | {"audience": service.stored_audience(db, task.id)}


@router.post("/manage", status_code=201)
def create_task(
    db: Db, actor: Manager, form: Form, request: Request,
    idempotency_key: Annotated[UUID | None, Header()] = None,
):
    data = parse_data(TaskInput, form)
    if idempotency_key is not None:
        fingerprint = sha256()
        parts = [form.data.encode(), b"1" if form.cover else b"0"]
        for upload in ([form.cover] if form.cover else []) + form.files:
            parts.extend((upload.name.encode(), upload.content))
        for part in parts:
            fingerprint.update(len(part).to_bytes(8, "big"))
            fingerprint.update(part)
        digest = fingerprint.hexdigest()
        lock_key = int.from_bytes(
            blake2b(f"tasks:create:{actor.id}:{idempotency_key}".encode(), digest_size=8).digest(),
            "big", signed=True,
        )
        db.execute(text("SET LOCAL lock_timeout = '8s'"))
        db.execute(select(func.pg_advisory_xact_lock(lock_key)))
        previous = db.execute(select(TaskTemplate, TaskTemplate.create_request_hash).where(
            TaskTemplate.created_by_id == actor.id, TaskTemplate.create_request_id == idempotency_key,
        )).one_or_none()
        if previous is not None:
            task, previous_hash = previous
            if digest != previous_hash:
                raise HTTPException(409, "Этот ключ уже использован для создания другого задания.")
            return service.serialize_tasks(db, [task])[0]
    task = service.save_task(db, data, form, actor.id, wallet_enabled=wallet_enabled(request))
    if idempotency_key is not None:
        task.create_request_id = idempotency_key
        task.create_request_hash = digest
    result = service.serialize_tasks(db, [task])[0]
    achievement_events = achievement_event(request, db, "task_created", actor.id, task.id)
    db.commit()
    deliver_achievements(request, db, achievement_events)
    return result


@router.put("/manage/{task_id}")
def update_task(task_id: PathId, db: Db, actor: Manager, form: Form, request: Request):
    data = parse_data(TaskInput, form)
    task = service.get_task(db, task_id, lock=True)
    service.save_task(db, data, form, actor.id, task, wallet_enabled=wallet_enabled(request))
    result = service.serialize_tasks(db, [task])[0]
    db.commit()
    return result


@router.put("/manage/{task_id}/archive", status_code=204)
def archive_task(task_id: PathId, data: ArchiveInput, db: Db, actor: Manager):
    task = service.get_task(db, task_id, lock=True)
    if (task.archived_at is not None) != data.archived:
        task.archived_at = service.now_utc() if data.archived else None
        task.published = False
        task.version += 1
        db.commit()
    return Response(status_code=204)


@router.get("/mine")
def own_tasks(db: Db, actor: Viewer, before: Cursor = None, limit: PageLimit = None):
    rows = service.owned_task_rows(db, actor, before=before, limit=limit + 1 if limit is not None else None)
    return task_page(db, rows, limit)


@router.get("/mine/{task_id}")
def own_task_detail(task_id: PathId, db: Db, actor: Viewer, history_limit: PageLimit = None):
    task = service.get_task(db, task_id)
    eligible = require_own_task(db, actor, task)
    now = service.now_utc()
    latest = service.latest_attempt(db, task.id, actor.id)
    state = service.own_state(task, latest, service.last_approval(db, task.id, actor.id), now, eligible)
    return service.task_detail(db, task, attempt=latest if state["attempt_id"] is not None else None) | {
        "mine": state, "history": service.attempt_history(db, task, actor.id, limit=history_limit),
    }


@router.get("/mine/{task_id}/history")
def own_task_history(task_id: PathId, db: Db, actor: Viewer, before: Cursor = None, limit: PageLimit = 25):
    task = service.get_task(db, task_id)
    require_own_task(db, actor, task)
    return page(service.attempt_history(db, task, actor.id, before=before,
                limit=limit + 1 if limit is not None else None), limit)


@router.post("/mine/{task_id}/take", status_code=201)
def take_task(task_id: PathId, db: Db, actor: Viewer):
    task = service.get_task(db, task_id, lock=True)
    now = service.now_utc()
    if not service.is_published(task) or service.is_expired(task, now) or not service.eligible(db, task.id, actor):
        raise HTTPException(409, "Задание сейчас недоступно для взятия.")
    state = service.own_state(
        task, service.active_attempt(db, task.id, actor.id), service.last_approval(db, task.id, actor.id), now, True,
    )
    if not state["can_start"]:
        raise HTTPException(409, "Сейчас нельзя начать новую попытку.")
    attempt = Attempt(
        task_id=task.id, user_id=actor.id, status="in_progress", started_at=now, changed_at=now,
        currency_id=task.currency_id, reward_amount=task.reward_amount,
    )
    db.add(attempt)
    db.flush()
    service.add_event(db, attempt, "in_progress", now, actor.id)
    result = {"id": attempt.id}
    db.commit()
    return result


@router.post("/mine/{task_id}/attempts/{attempt_id}/abandon", status_code=204)
def abandon_attempt(task_id: PathId, attempt_id: PathId, db: Db, actor: Viewer):
    task = service.get_task(db, task_id, lock=True)
    attempt = require_owned_attempt(db, actor, task, attempt_id)
    now = service.now_utc()
    if attempt.status not in EXPIRING_STATUSES or service.is_expired(task, now):
        raise HTTPException(409, "Отказ доступен до сдачи открытой попытки.")
    service.transition(db, attempt, "abandoned", now, actor.id)
    db.commit()
    return Response(status_code=204)


@router.post("/mine/{task_id}/attempts/{attempt_id}/submit", status_code=204)
def submit_attempt(task_id: PathId, attempt_id: PathId, db: Db, actor: Viewer, form: Form):
    data = parse_data(SubmissionInput, form)
    if form.cover or not (data.text or form.files):
        raise HTTPException(422, "Добавьте текстовый ответ или вложение.")
    task = service.get_task(db, task_id, lock=True)
    attempt = require_owned_attempt(db, actor, task, attempt_id)
    now = service.now_utc()
    if attempt.status not in EXPIRING_STATUSES or service.is_expired(task, now) or not service.is_published(task):
        raise HTTPException(409, "Срок истёк или попытка недоступна для сдачи.")
    event = service.transition(db, attempt, "in_review", now, actor.id, data.text)
    db.flush()
    for file in form.files:
        service.store_file(db, task.id, "submission", file, event)
    db.commit()
    return Response(status_code=204)


@router.get("/review")
def review_queue(db: Db, actor: Viewer, before: Annotated[int | None, Query(ge=1, le=2_147_483_647)] = None):
    scope = review_scope(db, actor)
    query = select(Attempt, TaskTemplate).join(TaskTemplate, Attempt.task_id == TaskTemplate.id).where(
        Attempt.status == "in_review",
    )
    if scope is not None:
        query = query.where(scope)
    if before is not None:
        query = query.where(Attempt.id < before)
    rows = db.execute(query.order_by(Attempt.id.desc()).limit(51)).all()
    user_ids = {attempt.user_id for attempt, _ in rows}
    user_ids.update(task.responsible_id for _, task in rows if task.responsible_id is not None)
    users = list_colleague_labels(db, active_only=False, user_ids=user_ids)
    details = service.serialize_tasks(db, [task for _, task in rows[:50]], attempts=[attempt for attempt, _ in rows[:50]])
    return {
        "items": [
            {
                "id": attempt.id, "task": detail, "submitted_at": attempt.changed_at,
                "participant": users.get(attempt.user_id), "responsible": users.get(task.responsible_id),
            }
            for (attempt, task), detail in zip(rows[:50], details, strict=True)
        ],
        "next": rows[49][0].id if len(rows) > 50 else None,
        "currency_icons": service.reward_icons(db, details),
    }


@router.get("/review/{task_id}/{attempt_id}")
def review_detail(task_id: PathId, attempt_id: PathId, db: Db, actor: Viewer):
    task = service.get_task(db, task_id)
    require_review(db, actor, task)
    attempt = service.get_attempt(db, attempt_id, task.id)
    user_ids = {attempt.user_id}
    if task.responsible_id is not None:
        user_ids.add(task.responsible_id)
    users = list_colleague_labels(db, active_only=False, user_ids=user_ids)
    return {
        "task": service.task_detail(db, task, attempt=attempt), "attempt": service.serialize_attempt(attempt, service.now_utc()),
        "participant": users.get(attempt.user_id), "responsible": users.get(task.responsible_id),
        "can_decide": attempt.status == "in_review",
    }


@router.post("/review/{task_id}/{attempt_id}", status_code=204)
def decide_review(task_id: PathId, attempt_id: PathId, data: ReviewInput, db: Db, actor: Viewer, request: Request):
    task = service.get_task(db, task_id, lock=True)
    require_review(db, actor, task)
    attempt = service.get_attempt(db, attempt_id, task.id)
    event_id = db.scalar(select(TaskEvent.id).where(
        TaskEvent.attempt_id == attempt.id, TaskEvent.kind == "submitted",
    ).order_by(TaskEvent.id.desc()).limit(1))
    if attempt.status != "in_review" or data.submission_id != event_id:
        raise HTTPException(409, "Сдача уже изменилась. Откройте свежую версию.")

    now = service.now_utc()
    achievement_events = []
    if data.decision == "approved":
        if attempt.currency_id is not None:
            if not wallet_enabled(request):
                raise HTTPException(409, "Кошелёк недоступен. Решение можно сохранить после его включения.")
            try:
                transaction = record_transaction(
                    db, user_id=attempt.user_id, currency_id=attempt.currency_id, amount=attempt.reward_amount,
                    source="tasks", operation_key=f"attempt:{attempt.id}", actor_id=actor.id,
                    purpose="reward", comment=f"Награда за задание «{task.title}»",
                )
            except WalletConflict as exc:
                raise HTTPException(409, str(exc)) from exc
            attempt.wallet_transaction_id = transaction.id
        attempt.approved_at = now
        achievement_events = achievement_event(request, db, "task_completed", attempt.user_id, attempt.id)
    service.transition(db, attempt, data.decision, now, actor.id, data.comment)
    if data.decision == "revision" and service.is_expired(task, now):
        service.transition(db, attempt, "expired", now, None)
    db.commit()
    deliver_achievements(request, db, achievement_events)
    return Response(status_code=204)


@router.get("/history/tasks")
def history_tasks(db: Db, actor: Viewer, offset: Offset = 0, limit: PageLimit = None,
                  q: Annotated[str, Query(max_length=150)] = ""):
    scope = review_scope(db, actor)
    query = select(TaskTemplate).where(select(1).where(Attempt.task_id == TaskTemplate.id).exists())
    if scope is not None:
        query = query.where(scope)
    if q.strip():
        query = query.where(matches_text(TaskTemplate.title, q.strip()))
    tasks = db.scalars(query.order_by(TaskTemplate.title, TaskTemplate.id).offset(offset)
                       .limit(limit + 1 if limit is not None else None))
    return page([{"id": task.id, "title": task.title} for task in tasks], limit, offset=offset)


@router.get("/history/export")
def export_history(db: Db, actor: Viewer, start: date, end: date, tz: Annotated[str, Query(max_length=80)] = "Europe/Astrakhan"):
    scope = review_scope(db, actor)
    if end < start:
        raise HTTPException(422, "Конец периода должен быть не раньше начала.")
    zone = report_timezone(tz)
    return xlsx_download(db, f"tasks-{start}-{end}.xlsx", lambda output: history_xlsx(db, start, end, zone, scope, output))


@router.get("/history/{task_id}/people")
def history_people(
    task_id: PathId, db: Db, actor: Viewer, q: Annotated[str, Query(max_length=150)] = "",
    offset: Offset = 0, limit: PageLimit = None,
):
    task = service.get_task(db, task_id)
    require_review(db, actor, task)
    name = func.coalesce(func.nullif(colleague_full_name(), ""), User.email)
    query = select(User.id, name).where(
        select(1).where(Attempt.task_id == task.id, Attempt.user_id == User.id).exists(),
        *(matches_text(name, word) for word in q.split()),
    ).order_by(name, User.id).offset(offset).limit(limit + 1 if limit is not None else 50)
    return page([{"id": user_id, "name": label} for user_id, label in db.execute(query)], limit, offset=offset)


@router.get("/history/{task_id}/people/{user_id}")
def history_for_person(
    task_id: PathId, user_id: PathId, db: Db, actor: Viewer, before: Cursor = None, limit: PageLimit = None,
):
    task = service.get_task(db, task_id)
    require_review(db, actor, task)
    return page(service.attempt_history(db, task, user_id, before=before,
                limit=limit + 1 if limit is not None else None), limit)


@router.get("/files/{file_id}")
def download_file(file_id: PathId, db: Db, actor: Viewer):
    file = db.get(TaskFile, file_id)
    if file is None:
        raise HTTPException(404, "Файл не найден.")
    task = service.get_task(db, file.task_id)
    if not can_review_task(db, actor, task):
        if file.event_id is None:
            require_own_task(db, actor, task)
        else:
            owner = db.scalar(select(Attempt.user_id).join(TaskEvent).where(TaskEvent.id == file.event_id))
            if owner != actor.id:
                raise HTTPException(404, "Файл не найден.")
    if file.expires_at is not None and file.expires_at <= service.now_utc():
        raise HTTPException(410, "Срок хранения файла истёк.")
    content = file.content
    if content is None:
        raise HTTPException(410, "Срок хранения файла истёк.")
    mime = file.mime if file.kind == "cover" else preview_mime(file.name, content)
    disposition = "inline" if mime else "attachment"
    return Response(content, media_type=mime or "application/octet-stream", headers={
        "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(file.name, safe='')}",
        "X-Content-Type-Options": "nosniff",
    })


@router.get("/maintenance")
def maintain_tasks(db: Db, authorization: Annotated[str | None, Header()] = None):
    secret = settings.cron_secret
    if secret is None or not compare_digest((authorization or "").encode(), f"Bearer {secret.get_secret_value()}".encode()):
        raise HTTPException(401, "Недоступно.")
    total = {"expired_attempts": 0, "purged_files": 0}
    until = monotonic() + 10
    while True:
        batch = service.cleanup_batch(db)
        db.commit()
        for key in total:
            total[key] += batch[key]
        if not any(batch.values()):
            return total | {"budget_exhausted": False}
        if monotonic() >= until:
            return total | {"budget_exhausted": True}
