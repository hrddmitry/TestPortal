"""Подставить русские названия вместо кодов прав управления."""

import sqlalchemy as sa
from alembic import op

revision = "4fbd8205c137"
down_revision = "2d56ff8ab8ea"
branch_labels = None
depends_on = None

NAMES = {
    "access.manage": "Управление отделами и должностями",
    "groups.manage": "Управление группами",
    "permissions.manage": "Управление правами",
    "roles.manage": "Управление ролями",
    "users.manage": "Управление сотрудниками",
}


def upgrade() -> None:
    permissions = sa.table("permissions", sa.column("code", sa.String), sa.column("name", sa.String))
    for code, name in NAMES.items():
        op.execute(
            permissions.update()
            .where(permissions.c.code == code, sa.func.btrim(permissions.c.name).in_([code, ""]))
            .values(name=name)
        )


def downgrade() -> None:
    # Русские названия совместимы со старым кодом. Сохраняем их при откате.
    pass
