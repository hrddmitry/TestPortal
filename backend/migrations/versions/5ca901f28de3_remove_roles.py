"""Перенести назначенные права и удалить роли."""

import sqlalchemy as sa
from alembic import op

revision = "5ca901f28de3"
down_revision = "4fbd8205c137"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        LOCK TABLE users, roles, user_roles, role_permissions, user_permissions,
            user_permission_denials, permissions, section_assignments_users IN ACCESS EXCLUSIVE MODE
    """)
    op.add_column(
        "section_assignments_users", sa.Column("scope", sa.Integer(), server_default="2", nullable=False)
    )
    op.drop_constraint("section_assignments_users_pkey", "section_assignments_users", type_="primary")
    op.create_primary_key("section_assignments_users_pkey", "section_assignments_users", ["subject_id", "key", "scope"])
    op.create_check_constraint(
        "ck_section_assignments_users_scope", "section_assignments_users",
        "(scope = 0 AND value = 1) OR (scope = 1 AND value IN (0, 1)) OR scope = 2",
    )

    # Исходные разрешения сотрудника уступают назначениям от группы, отдела и должности.
    op.execute("""
        INSERT INTO section_assignments_users (subject_id, key, value, scope)
        SELECT ur.user_id, p.code, 1, 0
        FROM user_roles AS ur
        JOIN role_permissions AS rp ON rp.role_id = ur.role_id
        JOIN permissions AS p ON p.id = rp.permission_id
        WHERE p.code <> 'roles.manage'
    """)
    # Прямые разрешения и запреты остаются на уровне пользователя.
    op.execute("""
        INSERT INTO section_assignments_users (subject_id, key, value, scope)
        SELECT direct.user_id, p.code, min(direct.value), 1
        FROM (
            SELECT user_id, permission_id, 1 AS value FROM user_permissions
            UNION ALL
            SELECT user_id, permission_id, 0 AS value FROM user_permission_denials
        ) AS direct
        JOIN permissions AS p ON p.id = direct.permission_id
        WHERE p.code <> 'roles.manage'
        GROUP BY direct.user_id, p.code
    """)

    op.execute("DROP TRIGGER ensure_role_on_user_insert ON users")
    op.execute("DROP TRIGGER ensure_role_on_assignment_change ON user_roles")
    op.execute("DROP TRIGGER prevent_default_role_permission ON role_permissions")
    op.execute("DROP FUNCTION ensure_user_role()")
    op.execute("DROP FUNCTION prevent_default_role_permission()")
    for table in ("user_roles", "role_permissions", "user_permissions", "user_permission_denials", "roles"):
        op.drop_table(table)
    op.execute("DELETE FROM section_assignments_users WHERE key = 'roles.manage'")
    op.execute("DELETE FROM permissions WHERE code = 'roles.manage'")


def downgrade() -> None:
    # Имена ролей и их прежняя группировка не входят в новую модель.
    raise RuntimeError("Для возврата ролей восстановите резервную копию до миграции 5ca901f28de3.")
