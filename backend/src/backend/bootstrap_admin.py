from getpass import getpass

from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from backend.core.database import engine
import backend.modules.access.models  # noqa: F401
from backend.modules.auth.security import hash_password
from backend.modules.roles.models import Permission, Role
from backend.modules.users.models import User
from backend.modules.users.schemas import UserCreate


ADMIN_PERMISSIONS = {
    "users.manage": "Управление сотрудниками",
    "roles.manage": "Управление ролями",
    "permissions.manage": "Управление правами",
    "groups.manage": "Управление группами",
    "access.manage": "Управление отделами и должностями",
}


def create_first_admin(db: Session, data: UserCreate) -> None:
    db.execute(text("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE"))
    if db.scalar(select(User.id).limit(1)) is not None:
        raise SystemExit("Первичного администратора можно создать только в базе без пользователей.")

    permissions = {
        permission.code: permission
        for permission in db.scalars(select(Permission).where(Permission.code.in_(ADMIN_PERMISSIONS)))
    }
    role = db.scalar(select(Role).where(Role.name == "Administrator"))
    if role is None:
        role = Role(name="Administrator")
    for code, name in ADMIN_PERMISSIONS.items():
        permission = permissions.get(code) or Permission(code=code, name=name)
        if permission not in role.permissions:
            role.permissions.append(permission)

    db.add(User(
        email=data.email,
        first_name=data.first_name,
        last_name=data.last_name,
        is_active=True,
        password_hash=hash_password(data.password),
        roles=[role],
    ))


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
