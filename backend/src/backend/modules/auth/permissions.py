from fastapi import Depends, HTTPException, status
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.modules.auth.dependencies import get_current_user_id
from backend.modules.permissions.section_access import resolve_access
from backend.modules.users.models import User


def require_permission(*permission_codes: str):
    def checker(
        current_user_id: int = Depends(get_current_user_id),
        db: Session = Depends(get_db),
    ) -> User:
        user = db.get(User, current_user_id)

        if user is None or not user.is_active or user.deleted_at is not None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="User is inactive or not found",
            )

        if not resolve_access(db, user).codes.issuperset(permission_codes):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Permission denied",
            )

        return user

    return checker
