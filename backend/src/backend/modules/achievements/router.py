from base64 import b64decode
from binascii import Error as Base64Error
from datetime import date, datetime, timezone
from hashlib import sha256
from hmac import compare_digest
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, Field, StringConstraints, field_validator
from sqlalchemy import and_, distinct, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from backend.config import settings
from backend.core.database import get_db
from backend.core.search import matches_text
from backend.core.xlsx import report_timezone, xlsx_download
from backend.modules.achievements import rules, service
from backend.modules.achievements.models import Achievement, Grant, ManualBatch
from backend.modules.achievements.public_api import AchievementConflict, RewardUnavailable, issue, lock_definition
from backend.modules.achievements.report import grants_xlsx
from backend.modules.auth.permissions import require_permission
from backend.modules.permissions.section_access import resolve_access
from backend.modules.users.public_api import User, colleague_cards, matching_colleague_ids
from backend.modules.wallet.public_api import MAX_AMOUNT, available_currency_ids, available_currency_options

router = APIRouter(prefix="/api/achievements", tags=["achievements"])
Db = Annotated[Session, Depends(get_db)]
Actor = Annotated[User, Depends(require_permission())]
Viewer = Annotated[User, Depends(require_permission("achievements.view"))]
Manager = Annotated[User, Depends(require_permission("achievements.manage"))]
Search = Annotated[str, Query(max_length=160, pattern=r"^[^\x00]*$")]
Cursor = Annotated[int | None, Query(gt=0, le=2_147_483_647)]
RequestKey = Annotated[UUID, Header(alias="Idempotency-Key")]
Id = Annotated[int, Field(gt=0, le=2_147_483_647)]
PathId = Annotated[int, Path(gt=0, le=2_147_483_647)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
PAGE_SIZE = 30
BATCH_SIZE = 500
MAX_IMAGE_BYTES = 500_000


class Audience(BaseModel):
    users: set[Id] = Field(default_factory=set, max_length=20_000)
    departments: set[Id] = Field(default_factory=set, max_length=20_000)
    positions: set[Id] = Field(default_factory=set, max_length=20_000)
    groups: set[Id] = Field(default_factory=set, max_length=20_000)

    def digest_value(self) -> dict[str, list[int]]:
        return {kind: sorted(ids) for kind, ids in self.model_dump().items()}


class DefinitionInput(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
    description: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    hint: Description = ""
    comment: Description = ""
    image: str | None = None
    visibility: Literal["all", "list", "hidden"] = "all"
    repeatable: bool = False
    rule: Literal["birthday", "hired_month", "hired_year", "quest_completed", "quest_created",
                  "task_completed", "task_created"] | None = None
    subjects: Audience = Field(default_factory=Audience)
    currency_id: Id | None = None
    amount: Annotated[int, Field(gt=0, le=MAX_AMOUNT)] | None = None

    @field_validator("title", "description", "hint", "comment")
    @classmethod
    def check_text(cls, value: str) -> str:
        if "\x00" in value:
            raise ValueError("Удалите нулевой символ из текста.")
        return value


class DefinitionUpdate(DefinitionInput):
    version: Id


def wallet_enabled(request: Request) -> bool:
    return request.app.state.optional_modules.get("wallet") == "enabled"


def get_definition(db: Session, achievement_id: Id, *, lock: bool = False) -> Achievement:
    definition = db.get(Achievement, achievement_id, with_for_update={"key_share": True} if lock else None)
    if definition is None:
        raise HTTPException(404, "Достижение не найдено.")
    return definition


def search_query(statement, column, q: str):
    for term in q.split():
        statement = statement.where(matches_text(column, term))
    return statement


def page_query(statement, column, before: int | None):
    if before is not None:
        statement = statement.where(column < before)
    return statement.order_by(column.desc()).limit(PAGE_SIZE + 1)


def page(rows, identifier, render):
    return {
        "items": [render(row) for row in rows[:PAGE_SIZE]],
        "next": identifier(rows[PAGE_SIZE - 1]) if len(rows) > PAGE_SIZE else None,
    }


def catalog_visibility(db: Session, actor: User):
    return and_(Achievement.archived_at.is_(None), or_(
        Achievement.visibility == "all", and_(Achievement.visibility == "list", service.audience_for(db, actor)),
    ))


@router.get("/catalog")
def catalog(db: Db, actor: Viewer, q: Search = "", before: Cursor = None, unearned: bool = False):
    progress = service.earned_counts(actor.id)
    visible = catalog_visibility(db, actor)
    statement = select(Achievement, progress.c.count, progress.c.received_at).outerjoin(
        progress, progress.c.achievement_id == Achievement.id,
    ).where(visible)
    if unearned:
        statement = statement.where(progress.c.count.is_(None))
    rows = db.execute(page_query(search_query(statement, Achievement.title, q), Achievement.id, before)).all()
    total, earned = db.execute(select(func.count(Achievement.id), func.count(progress.c.achievement_id)).outerjoin(
        progress, progress.c.achievement_id == Achievement.id,
    ).where(visible)).one()
    return page(rows, lambda row: row[0].id, lambda row: service.read_card(row[0], row[1] or 0, row[2])) | {
        "total": total, "earned": earned,
    }


@router.get("/profiles/{user_id}")
def profile_badges(user_id: PathId, db: Db, actor: Actor, before: Cursor = None):
    if user_id != actor.id:
        if "colleagues.view" not in resolve_access(db, actor).codes:
            raise HTTPException(403, "Недостаточно прав для просмотра профиля коллеги.")
        target = db.get(User, user_id)
        if target is None or not target.is_active or target.deleted_at is not None:
            raise HTTPException(404, "Сотрудник не найден.")
    progress = service.earned_counts(user_id)
    statement = select(Achievement, progress.c.count, progress.c.received_at).join(
        progress, progress.c.achievement_id == Achievement.id,
    )
    rows = db.execute(page_query(statement, Achievement.id, before)).all()
    return page(rows, lambda row: row[0].id, lambda row: service.read_card(*row)) | {
        "total": db.scalar(select(func.count()).select_from(progress)),
    }


@router.get("/images/{achievement_id}")
def image(achievement_id: PathId, db: Db, actor: Actor):
    rights = resolve_access(db, actor).codes
    access = [service.active_grants(actor.id).exists()]
    if "colleagues.view" in rights:
        access.append(select(Grant.id).join(User, User.id == Grant.user_id).where(
            Grant.achievement_id == Achievement.id, Grant.revoked_at.is_(None), User.is_active, User.deleted_at.is_(None),
        ).exists())
    if "achievements.view" in rights:
        access.append(catalog_visibility(db, actor))
    statement = select(Achievement.image).where(Achievement.id == achievement_id)
    if "achievements.manage" not in rights:
        statement = statement.where(or_(*access))
    content = db.scalar(statement)
    if content is None:
        raise HTTPException(404, "Изображение не найдено.")
    return Response(content, media_type="image/jpeg", headers={"X-Content-Type-Options": "nosniff"})


@router.get("/notifications")
def pending_notifications(db: Db, actor: Actor):
    rows = db.execute(select(Grant, Achievement).join(Achievement, Achievement.id == Grant.achievement_id)
        .where(Grant.user_id == actor.id, Grant.acknowledged_at.is_(None), Grant.revoked_at.is_(None))
        .order_by(Grant.id).limit(10)).all()
    return [{
        "id": grant.id, "card": service.read_card(definition, 1, grant.created_at),
        "text": grant.notification_text, "comment": grant.notification_comment,
        "wallet_reward": grant.transaction_id is not None,
    } for grant, definition in rows]


@router.get("/maintenance")
def maintain(request: Request, db: Db, authorization: Annotated[str | None, Header()] = None):
    secret = settings.cron_secret
    if secret is None or not compare_digest((authorization or "").encode(), f"Bearer {secret.get_secret_value()}".encode()):
        raise HTTPException(401, "Недоступно.")
    queued = rules.enqueue_calendar(db, rules.portal_today())
    return {"queued": queued} | rules.process_events(db, wallet_enabled=wallet_enabled(request))


@router.put("/notifications/{grant_id}/acknowledge", status_code=204)
def acknowledge(grant_id: PathId, db: Db, actor: Actor):
    db.execute(update(Grant).where(
        Grant.id == grant_id, Grant.user_id == actor.id, Grant.acknowledged_at.is_(None),
    ).values(acknowledged_at=func.now()))
    db.commit()
    return Response(status_code=204)


@router.get("/manage/options")
def options(request: Request, db: Db, actor: Manager):
    currencies = available_currency_options(db, "reward") if wallet_enabled(request) else []
    return {
        "subjects": {kind: [{"id": key, "name": label} for key, label in entries.items()]
                     for kind, entries in service.subject_options(db).items()},
        "currencies": {item["id"]: item["name"] for item in currencies},
        "currency_options": currencies,
    }


@router.get("/manage")
def definitions(db: Db, actor: Manager, q: Search = "", before: Cursor = None, archived: bool = False):
    statement = select(Achievement).where(
        Achievement.archived_at.is_not(None) if archived else Achievement.archived_at.is_(None),
    )
    rows = db.scalars(page_query(search_query(statement, Achievement.title, q), Achievement.id, before)).all()
    return page(rows, lambda row: row.id, service.read_definition)


@router.get("/manage/statistics")
def statistics(db: Db, actor: Manager, q: Search = "", before: Cursor = None):
    statement = select(Achievement).where(Achievement.archived_at.is_(None))
    rows = db.scalars(page_query(search_query(statement, Achievement.title, q), Achievement.id, before)).all()
    summaries = {
        key: (grants, holders) for key, grants, holders in db.execute(select(
            Grant.achievement_id, func.count(), func.count(distinct(Grant.user_id)),
        ).where(Grant.revoked_at.is_(None), Grant.achievement_id.in_([item.id for item in rows])).group_by(
            Grant.achievement_id,
        ))
    }
    return page(rows, lambda row: row.id, lambda row: {
        "id": row.id, "title": row.title, "grants": summaries.get(row.id, (0, 0))[0],
        "holders": summaries.get(row.id, (0, 0))[1],
    })


@router.get("/manage/statistics/export")
def export_statistics(
    db: Db, actor: Manager, start: date, end: date, q: Search = "",
    tz: Annotated[str, Query(max_length=80)] = "Europe/Astrakhan",
):
    if end < start:
        raise HTTPException(422, "Конец периода должен быть не раньше начала.")
    zone = report_timezone(tz)
    return xlsx_download(
        db, f"achievements-{start}-{end}.xlsx", lambda output: grants_xlsx(db, start, end, zone, q, output),
    )


def validate_subjects(db: Session, subjects: dict[str, set[int]], previous: dict[str, list[int]] | None = None):
    if not any(subjects.values()):
        return
    options = service.subject_options(db)
    if any(ids - options[kind].keys() - set((previous or {}).get(kind, [])) for kind, ids in subjects.items()):
        raise HTTPException(422, "Один или несколько выбранных адресатов больше недоступны.")


def definition_fields(
    request: Request, db: Session, data: DefinitionInput, previous: Achievement | None = None,
):
    fields = data.model_dump(exclude={"image", "subjects", "version"})
    if previous is None or data.rule != previous.rule:
        fields["rule_since"] = rules.portal_today() if data.rule else None
    subjects = data.subjects.model_dump() if data.visibility == "list" else Audience().model_dump()
    validate_subjects(db, subjects, service.stored_audience(db, previous.id) if previous else None)
    if (data.currency_id is None) != (data.amount is None):
        raise HTTPException(422, "Выберите валюту и укажите сумму награды.")
    if data.currency_id is not None and (previous is None or data.currency_id != previous.currency_id):
        if not wallet_enabled(request) or db.scalar(available_currency_ids("reward", data.currency_id)) is None:
            raise HTTPException(422, "Выбранная валюта недоступна для наград.")
    if data.image is not None:
        if len(data.image) > 4 * ((MAX_IMAGE_BYTES + 2) // 3):
            raise HTTPException(413, "Изображение должно занимать до 500 КБ.")
        try:
            content = b64decode(data.image, validate=True)
        except (ValueError, Base64Error):
            raise HTTPException(422, "Не удалось прочитать изображение.") from None
        if len(content) > MAX_IMAGE_BYTES or not (content.startswith(b"\xff\xd8\xff") and content.endswith(b"\xff\xd9")):
            raise HTTPException(422, "Загрузите изображение через редактор.")
        fields["image"] = content
    elif previous is None:
        raise HTTPException(422, "Добавьте изображение.")
    return fields, subjects


@router.post("/manage", status_code=201)
def create_definition(request: Request, db: Db, actor: Manager, key: RequestKey, data: DefinitionInput):
    digest = sha256((data.model_dump_json(exclude={"subjects"}) + repr(data.subjects.digest_value())).encode()).hexdigest()
    lookup = select(Achievement).where(Achievement.creator_id == actor.id, Achievement.request_id == key)
    definition = db.scalar(lookup)
    if definition is None:
        fields, subjects = definition_fields(request, db, data)
        definition = db.scalar(insert(Achievement).values(
            **fields, creator_id=actor.id, request_id=key, request_hash=digest,
        ).on_conflict_do_nothing(constraint="uq_achievements_create").returning(Achievement))
        if definition is None:
            definition = db.scalars(lookup).one()
        else:
            service.save_audience(db, definition.id, subjects)
    if definition.request_hash != digest:
        raise HTTPException(409, "С этим ключом уже сохранено другое достижение.")
    result = service.read_definition(definition)
    db.commit()
    return result


@router.get("/manage/{achievement_id}")
def definition(achievement_id: PathId, db: Db, actor: Manager):
    item = get_definition(db, achievement_id)
    return service.read_definition(item) | {"subjects": service.stored_audience(db, item.id)}


@router.put("/manage/{achievement_id}")
def edit_definition(achievement_id: PathId, request: Request, db: Db, actor: Manager, data: DefinitionUpdate):
    item = get_definition(db, achievement_id, lock=True)
    if data.version != item.version:
        raise HTTPException(409, "Достижение изменилось. Откройте свежую версию перед сохранением.")
    fields, subjects = definition_fields(request, db, data, item)
    if "image" in fields:
        item.image_version += 1
    for field, value in fields.items():
        setattr(item, field, value)
    service.save_audience(db, item.id, subjects)
    item.version += 1
    result = service.read_definition(item)
    db.commit()
    return result


class ArchiveInput(BaseModel):
    version: Id
    archived: bool


@router.put("/manage/{achievement_id}/archive", status_code=204)
def archive(achievement_id: PathId, db: Db, actor: Manager, data: ArchiveInput):
    item = get_definition(db, achievement_id, lock=True)
    if data.version != item.version:
        raise HTTPException(409, "Достижение изменилось. Обновите список.")
    item.archived_at = datetime.now(timezone.utc) if data.archived else None
    if not data.archived and item.rule is not None:
        item.rule_since = rules.portal_today()
    item.version += 1
    db.commit()
    return Response(status_code=204)


@router.get("/manage/{achievement_id}/grants")
def holders(achievement_id: PathId, db: Db, actor: Manager, q: Search = "", before: Cursor = None):
    get_definition(db, achievement_id)
    statement = select(Grant).where(Grant.achievement_id == achievement_id, Grant.revoked_at.is_(None))
    for term in q.split():
        statement = statement.where(Grant.user_id.in_(matching_colleague_ids(term)))
    rows = db.scalars(page_query(statement, Grant.id, before)).all()
    people = colleague_cards(db, {row.user_id for row in rows[:PAGE_SIZE]})
    return page(rows, lambda row: row.id, lambda row: {
        "id": row.id, "user_id": row.user_id, "name": people[row.user_id].name, "received_at": row.created_at,
    }) | {"latest": db.scalar(select(func.max(Grant.id)).where(
        Grant.achievement_id == achievement_id, Grant.revoked_at.is_(None),
    ))}


@router.post("/manage/{achievement_id}/grants")
def give(achievement_id: PathId, request: Request, db: Db, actor: Manager, key: RequestKey, data: Audience):
    subjects = data.model_dump()
    digest = sha256(repr((achievement_id, data.digest_value())).encode()).hexdigest()
    batch = db.scalar(insert(ManualBatch).values(
        actor_id=actor.id, request_id=key, request_hash=digest,
    ).on_conflict_do_nothing().returning(ManualBatch))
    if batch is None:
        batch = db.get(ManualBatch, (actor.id, key))
        if batch.request_hash != digest:
            raise HTTPException(409, "С этим ключом уже выполнена другая выдача.")
        return {"issued": batch.issued, "skipped": batch.skipped}
    validate_subjects(db, subjects)
    targets = service.recipients(db, subjects, BATCH_SIZE)
    if not targets:
        raise HTTPException(422, "Выберите получателей достижения.")
    if len(targets) > BATCH_SIZE:
        raise HTTPException(422, f"За один раз можно выбрать до {BATCH_SIZE} сотрудников.")
    try:
        lock_definition(db, achievement_id)
        issued = sum(issue(
            db, achievement_id=achievement_id, user_id=user_id, source="manual", event_key=f"{actor.id}:{key}",
            wallet_enabled=wallet_enabled(request), actor_id=actor.id,
        ) for user_id in targets)
    except AchievementConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except RewardUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    batch.issued = issued
    batch.skipped = len(targets) - issued
    result = {"issued": batch.issued, "skipped": batch.skipped}
    db.commit()
    return result


@router.delete("/manage/{achievement_id}/grants/{grant_id}", status_code=204)
def revoke(achievement_id: PathId, grant_id: PathId, db: Db, actor: Manager):
    get_definition(db, achievement_id, lock=True)
    revoked = db.scalar(update(Grant).where(
        Grant.id == grant_id, Grant.achievement_id == achievement_id,
    ).values(revoked_at=func.coalesce(Grant.revoked_at, func.now()),
             revoked_by_id=func.coalesce(Grant.revoked_by_id, actor.id)).returning(Grant.id))
    if revoked is None:
        raise HTTPException(404, "Выдача не найдена.")
    db.commit()
    return Response(status_code=204)


@router.delete("/manage/{achievement_id}/grants", status_code=204)
def revoke_all(achievement_id: PathId, db: Db, actor: Manager, through: Annotated[int, Query(gt=0, le=2_147_483_647)]):
    get_definition(db, achievement_id, lock=True)
    db.execute(update(Grant).where(
        Grant.achievement_id == achievement_id, Grant.revoked_at.is_(None), Grant.id <= through,
    ).values(revoked_at=func.now(), revoked_by_id=actor.id))
    db.commit()
    return Response(status_code=204)
