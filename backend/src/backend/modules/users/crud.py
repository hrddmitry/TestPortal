from base64 import b64encode

from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.modules.auth.security import hash_password
from backend.modules.users.models import User, UserAvatar
from backend.modules.users.schemas import UserCreate


def create_user(db: Session, data: UserCreate) -> User:
    user = User(
        email=data.email,
        first_name=data.first_name,
        last_name=data.last_name,
        avatar=data.avatar,
        birthday=data.birthday,
        location=data.location,
        phone=data.phone,
        about=data.about,
        hired_at=data.hired_at,
        is_active=data.is_active,
        password_hash=hash_password(data.password),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def get_user(db: Session, user_id: int, *, for_update: bool = False) -> User | None:
    user = db.get(User, user_id, with_for_update=for_update)
    return user if user is not None and user.deleted_at is None else None


def get_avatar(db: Session, user: User) -> str | None:
    uploaded = db.get(UserAvatar, user.id)
    if uploaded is None:
        return user.avatar
    return f"data:image/jpeg;base64,{b64encode(uploaded.image).decode('ascii')}"


def list_users(db: Session) -> list[User]:
    result = db.execute(select(User).where(User.deleted_at.is_(None)).order_by(User.id))
    return list(result.scalars().all())
