import logging
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone
from time import monotonic
from zoneinfo import ZoneInfo

from sqlalchemy import and_, func, literal, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from backend.modules.achievements.models import Achievement, CalendarWork, RuleEvent
from backend.modules.achievements.public_api import AchievementConflict, RewardUnavailable, issue
from backend.modules.users.public_api import User

logger = logging.getLogger(__name__)
CALENDAR_RULES = ("birthday", "hired_month", "hired_year")
CALENDAR_BATCH = 500
PORTAL_TIME_ZONE = ZoneInfo("Europe/Astrakhan")


def portal_today() -> date:
    return datetime.now(PORTAL_TIME_ZONE).date()


def enqueue_event(db: Session, *, rule: str, user_id: int, event_key: str) -> list[int]:
    records = select(Achievement.id, literal(user_id), literal(rule), literal(event_key)).where(
        Achievement.rule == rule, Achievement.archived_at.is_(None),
    ).order_by(Achievement.id)
    return list(db.scalars(insert(RuleEvent).from_select(
        ["achievement_id", "user_id", "rule", "event_key"], records,
    ).on_conflict_do_nothing(constraint="uq_achievement_rule_event").returning(RuleEvent.id)))


def _hire_rule_condition(due: date, months: int):
    month_index = due.year * 12 + due.month - 1 - months
    year, month = divmod(month_index, 12)
    month += 1
    last_day = monthrange(year, month)[1]
    days = range(due.day, last_day + 1) if due.day == monthrange(due.year, due.month)[1] else [due.day]
    return User.hired_at.in_([date(year, month, day) for day in days if day <= last_day])


def _date_rule_condition(rule: str, due: date):
    if rule == "birthday":
        days = [due.day]
        if due.month == 2 and due.day == 28 and monthrange(due.year, 2)[1] == 28:
            days.append(29)
        return and_(User.birthday <= due, func.extract("month", User.birthday) == due.month,
                    func.extract("day", User.birthday).in_(days))
    return _hire_rule_condition(due, 1 if rule == "hired_month" else 12)


def enqueue_calendar(db: Session, today: date, *, seconds: float = 4) -> int:
    total = 0
    deadline = monotonic() + seconds
    # Повторно проверяем недавние даты, сохраняя также незавершённые более старые.
    db.execute(insert(CalendarWork).values([
        {"due": today - timedelta(days=offset), "rule": rule}
        for offset in reversed(range(7)) for rule in CALENDAR_RULES
    ]).on_conflict_do_nothing())
    db.commit()
    while monotonic() < deadline:
        work = db.scalar(select(CalendarWork).order_by(CalendarWork.due, CalendarWork.rule)
                         .limit(1).with_for_update(skip_locked=True))
        if work is None:
            db.commit()
            break
        due, rule = work.due, work.rule
        event_key = str(due.year) if rule == "birthday" else "milestone"
        previous = select(RuleEvent.id).where(
            RuleEvent.achievement_id == Achievement.id, RuleEvent.user_id == User.id,
            RuleEvent.rule == rule, RuleEvent.event_key == event_key,
        ).correlate(Achievement, User)
        targets = select(Achievement.id, User.id, literal(rule), literal(event_key)).select_from(
            Achievement,
        ).join(User, _date_rule_condition(rule, due)).where(
            Achievement.rule == rule, Achievement.archived_at.is_(None), Achievement.rule_since <= due,
            User.is_active, User.deleted_at.is_(None), ~previous.exists(),
        ).order_by(Achievement.id, User.id).limit(CALENDAR_BATCH)
        added = db.scalars(insert(RuleEvent).from_select(
            ["achievement_id", "user_id", "rule", "event_key"], targets,
        ).on_conflict_do_nothing(constraint="uq_achievement_rule_event").returning(RuleEvent.id)).all()
        total += len(added)
        if len(added) < CALENDAR_BATCH and not db.scalar(select(targets.exists())):
            db.delete(work)
        db.commit()
    return total


def process_events(db: Session, *, wallet_enabled: bool, ids: list[int] | None = None, seconds: float = 4) -> dict:
    processed = deferred = 0
    deadline = monotonic() + seconds
    while monotonic() < deadline:
        statement = select(RuleEvent).where(RuleEvent.processed_at.is_(None), RuleEvent.retry_at <= func.now())
        if ids is not None:
            statement = statement.where(RuleEvent.id.in_(ids))
        event = db.scalar(statement.order_by(RuleEvent.retry_at, RuleEvent.id).limit(1).with_for_update(skip_locked=True))
        if event is None:
            db.commit()
            break
        try:
            with db.begin_nested():
                definition = db.get(Achievement, event.achievement_id, populate_existing=True,
                                    with_for_update={"key_share": True})
                if definition.archived_at is None and definition.rule == event.rule:
                    issue(
                        db, achievement_id=event.achievement_id, user_id=event.user_id, source="rule",
                        event_key=str(event.id), wallet_enabled=wallet_enabled,
                    )
        except (AchievementConflict, RewardUnavailable, OperationalError):
            logger.warning("Отложена автоматическая выдача достижения, событие %s", event.id)
            event.retry_at = datetime.now(timezone.utc) + timedelta(minutes=15)
            deferred += 1
        else:
            event.processed_at = datetime.now(timezone.utc)
            processed += 1
        db.commit()
    return {"processed": processed, "deferred": deferred}
