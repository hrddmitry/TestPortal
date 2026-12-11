from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.modules.groups.public_api import groups_for_directory_entries
from backend.modules.permissions.models import section_assignments
from backend.modules.permissions.section_access import resolve_access
from backend.modules.users.models import User


def lock_access_changes(db: Session) -> None:
    # Назначение права и изменение состава должны видеть результаты друг друга.
    db.execute(select(func.pg_advisory_xact_lock(204512337, 1)))


def lock_and_check_permission(db: Session, actor: User, code: str) -> None:
    lock_access_changes(db)
    db.refresh(actor)
    if not actor.is_active or actor.deleted_at is not None or code not in resolve_access(db, actor).codes:
        raise HTTPException(403, "Недостаточно прав для выполнения операции.")


def protect_membership(
    db: Session, actor: User, subject: str, ids: set[int]
) -> None:
    affected = {subject: ids}
    if subject != "groups":
        affected["groups"] = groups_for_directory_entries(db, subject, ids)
    for kind, subject_ids in affected.items():
        table = section_assignments[kind]
        if subject_ids and db.scalar(select(table.c.subject_id).where(table.c.subject_id.in_(subject_ids)).limit(1)) is not None:
            if "permissions.manage" not in resolve_access(db, actor).codes:
                raise HTTPException(403, "Для изменения состава с назначенными правами нужно управление правами.")
            return
