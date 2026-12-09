from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from backend.modules.achievements.models import Achievement, Grant
from backend.modules.users.public_api import User
from backend.modules.wallet.public_api import WalletConflict, record_transaction


class AchievementConflict(Exception):
    pass


class RewardUnavailable(Exception):
    pass


def record_rule_event(db: Session, *, rule: str, user_id: int, event_key: str) -> list[int]:
    from backend.modules.achievements.rules import enqueue_event

    return enqueue_event(db, rule=rule, user_id=user_id, event_key=event_key)


def deliver_rule_events(db: Session, ids: list[int], *, wallet_enabled: bool) -> None:
    from backend.modules.achievements.rules import process_events

    if ids:
        process_events(db, wallet_enabled=wallet_enabled, ids=ids, seconds=2)


def available_achievements(db: Session, *, include_restricted: bool):
    conditions = [Achievement.archived_at.is_(None)]
    if not include_restricted:
        conditions.append(Achievement.visibility == "all")
    return list(db.execute(
        select(Achievement.id, Achievement.title).where(*conditions)
        .order_by(Achievement.title, Achievement.id)
    ))


def is_available(db: Session, achievement_id: int, *, include_restricted: bool) -> bool:
    conditions = [Achievement.id == achievement_id, Achievement.archived_at.is_(None)]
    if not include_restricted:
        conditions.append(Achievement.visibility == "all")
    return db.scalar(select(Achievement.id).where(*conditions)) is not None


def lock_definition(db: Session, achievement_id: int) -> Achievement:
    definition = db.get(Achievement, achievement_id, populate_existing=True, with_for_update={"key_share": True})
    if definition is None:
        raise AchievementConflict("Достижение не найдено.")
    return definition


def lock_recipient(db: Session, user_id: int, *, include_inactive: bool = False) -> bool:
    statement = select(User.id).where(User.id == user_id)
    if not include_inactive:
        statement = statement.where(User.is_active, User.deleted_at.is_(None))
    return db.scalar(statement.with_for_update(key_share=True)) is not None


def issue(
    db: Session, *, achievement_id: int, user_id: int, source: str, event_key: str,
    wallet_enabled: bool, actor_id: int | None = None, allow_archived: bool = False,
) -> bool:
    """Выдаёт достижение в транзакции источника. Повтор события возвращает False."""
    definition = lock_definition(db, achievement_id)
    existing = db.scalar(select(Grant).where(
        Grant.source == source, Grant.event_key == event_key, Grant.user_id == user_id,
    ))
    if existing is not None:
        if (existing.achievement_id, existing.actor_id) != (achievement_id, actor_id):
            raise AchievementConflict("Событие уже использовано для другой выдачи.")
        return False
    if definition.archived_at is not None and not allow_archived:
        raise AchievementConflict("Достижение в архиве.")
    if not lock_recipient(db, user_id, include_inactive=allow_archived):
        return False
    if not definition.repeatable and db.scalar(select(Grant.id).where(
        Grant.achievement_id == achievement_id, Grant.user_id == user_id,
    ).limit(1)) is not None:
        return False

    grant = db.scalar(insert(Grant).values(
        achievement_id=achievement_id, user_id=user_id, actor_id=actor_id, source=source,
        event_key=event_key, notification_text=definition.hint or definition.description,
        notification_comment=definition.comment,
    ).on_conflict_do_nothing(constraint="uq_achievement_grant_event").returning(Grant))
    if grant is None:
        raise AchievementConflict("Событие уже использовано для другой выдачи.")
    if definition.currency_id is not None:
        if not wallet_enabled:
            raise RewardUnavailable("Кошелёк временно недоступен. Повторите выдачу позже.")
        try:
            reward = record_transaction(
                db, user_id=user_id, currency_id=definition.currency_id, amount=definition.amount,
                source="achievements", operation_key=f"grant:{grant.id}", purpose="reward",
                comment=f"Достижение: {definition.title}", actor_id=actor_id,
            )
        except WalletConflict as exc:
            raise AchievementConflict(str(exc)) from exc
        grant.transaction_id = reward.id
        db.flush()
    return True
