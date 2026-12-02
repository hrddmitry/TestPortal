from getpass import getpass

from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from backend.core.database import engine
import backend.modules.access.models  # noqa: F401
from backend.modules.auth.security import hash_password
from backend.modules.permissions.models import section_assignments
from backend.modules.permissions.sections import Level
from backend.modules.users.models import User
from backend.modules.users.schemas import UserCreate


def create_first_admin(db: Session, data: UserCreate) -> None:
    db.execute(text("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE"))
    if db.scalar(select(User.id).limit(1)) is not None:
        raise SystemExit("Первичного администратора можно создать только в базе без пользователей.")

    user = User(
        email=data.email,
        first_name=data.first_name,
        last_name=data.last_name,
        is_active=True,
        password_hash=hash_password(data.password),
    )
    db.add(user)
    db.flush()
    db.execute(section_assignments["users"].insert(), [
        {"subject_id": user.id, "key": section, "value": Level.MANAGE}
        for section in ("settings", "groups", "colleagues")
    ])


def main() -> None:
    email = input("Email администратора: ")
    first_name = input("Имя: ").strip()
    last_name = input("Фамилия: ").strip()
    password = getpass("Пароль: ")
    if password != getpass("Повторите пароль: "):
        raise SystemExit("Пароли не совпадают.")
    if len(password) < 12 or len(password.encode()) > 72:
        raise SystemExit("Пароль должен содержать минимум 12 символов и занимать максимум 72 байта.")

    try:
        data = UserCreate(email=email, first_name=first_name, last_name=last_name, password=password)
    except ValidationError:
        raise SystemExit("Проверьте адрес электронной почты и пароль.") from None

    with Session(engine) as db, db.begin():
        create_first_admin(db, data)
    print("Первичный администратор создан.")


if __name__ == "__main__":
    main()
