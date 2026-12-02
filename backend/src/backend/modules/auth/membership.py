from fastapi import HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.modules.auth.permissions import get_section_access
from backend.modules.permissions.models import section_assignments
from backend.modules.users.models import User


def lock_access_changes(db: Session) -> None:
    # Назначение права и изменение состава должны видеть результаты друг друга.
    db.execute(select(func.pg_advisory_xact_lock(204512337, 1)))


def protect_membership(
    db: Session, request: Request, actor: User, subject: str, ids: set[int]
) -> None:
    affected = {subject: ids}
    automatic_groups = getattr(request.app.state, "groups_for_directory_entries", None)
    if subject != "groups" and automatic_groups is not None:
        affected["groups"] = automatic_groups(db, subject, ids)
    for kind, subject_ids in affected.items():
        table = section_assignments[kind]
        if subject_ids and db.scalar(select(table.c.subject_id).where(table.c.subject_id.in_(subject_ids)).limit(1)) is not None:
            if "permissions.manage" not in get_section_access(db, actor, request).codes:
                raise HTTPException(403, "Для изменения состава с назначенными правами нужно управление правами.")
            return
