"""Назначить одну роль каждому пользователю и сохранить объединение прежних прав.

Revision ID: 8d3f0b4a1c72
Revises: e76e71ef0b55
"""

from collections import defaultdict
from hashlib import sha256

from alembic import op
import sqlalchemy as sa
from sqlalchemy.engine import Connection


revision = "8d3f0b4a1c72"
down_revision = "e76e71ef0b55"
branch_labels = None
depends_on = None


def create_role(connection: Connection, name: str, description: str, *, is_default: bool = False) -> int:
    statement = sa.text("""
        INSERT INTO roles (name, description, is_default) VALUES (:name, :description, :is_default)
        ON CONFLICT (name) DO NOTHING RETURNING id
    """)
    candidate = name
    suffix = 1
    while True:
        role_id = connection.scalar(statement, {
            "name": candidate, "description": description, "is_default": is_default,
        })
        if role_id is not None:
            return role_id
        suffix += 1
        ending = f" ({suffix})"
        candidate = name[:100 - len(ending)] + ending


def upgrade() -> None:
    # Блокируем изменения назначений и прав до окончания переноса.
    op.execute("LOCK TABLE users, roles, user_roles, role_permissions IN SHARE ROW EXCLUSIVE MODE")
    op.add_column("roles", sa.Column(
        "is_default", sa.Boolean(), server_default=sa.false(), nullable=False,
        comment="Роль без прав для пользователей без назначения",
    ))
    connection = op.get_bind()
    default_id = create_role(connection, "Без прав", "Назначается автоматически.", is_default=True)
    role_names = {role_id: name for role_id, name in connection.execute(sa.text("SELECT id, name FROM roles"))}
    employees_by_roles = defaultdict(list)
    for user_id, role_ids in connection.execute(sa.text("""
        SELECT user_id, array_agg(role_id ORDER BY role_id)
        FROM user_roles GROUP BY user_id HAVING count(*) > 1
    """)):
        employees_by_roles[tuple(role_ids)].append(user_id)

    for role_ids, user_ids in sorted(employees_by_roles.items()):
        names = " + ".join(role_names[role_id] for role_id in role_ids)
        name = f"Совмещённая роль: {names}"
        if len(name) > 100:
            digest = sha256(",".join(map(str, role_ids)).encode()).hexdigest()[:12]
            name = f"Совмещённая роль {digest}"
        role_id = create_role(connection, name, f"Объединены права ролей: {names}.")
        connection.execute(sa.text("""
            INSERT INTO role_permissions (role_id, permission_id)
            SELECT DISTINCT :target, permission_id FROM role_permissions WHERE role_id = ANY(:sources)
        """), {"target": role_id, "sources": list(role_ids)})
        connection.execute(sa.text("DELETE FROM user_roles WHERE user_id = ANY(:users)"), {"users": user_ids})
        connection.execute(sa.text("""
            INSERT INTO user_roles (user_id, role_id)
            SELECT id, :role FROM users WHERE id = ANY(:users)
        """), {"role": role_id, "users": user_ids})

    connection.execute(sa.text("""
        INSERT INTO user_roles (user_id, role_id)
        SELECT id, :role FROM users
        WHERE NOT EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = users.id)
    """), {"role": default_id})
    op.create_index("uq_roles_default", "roles", ["is_default"], unique=True, postgresql_where=sa.text("is_default"))
    op.create_unique_constraint("uq_user_roles_user_id", "user_roles", ["user_id"])

    # Отложенная проверка позволяет явно назначить роль в транзакции создания пользователя.
    op.execute("""
        CREATE FUNCTION ensure_user_role() RETURNS trigger LANGUAGE plpgsql AS $$
        DECLARE employee_id integer;
        BEGIN
            IF TG_TABLE_NAME = 'users' THEN
                employee_id := NEW.id;
            ELSE
                employee_id := OLD.user_id;
            END IF;
            IF EXISTS (SELECT 1 FROM users WHERE id = employee_id)
                AND NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = employee_id) THEN
                INSERT INTO user_roles (user_id, role_id)
                SELECT employee_id, id FROM roles WHERE is_default
                ON CONFLICT (user_id) DO NOTHING;
                IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM user_roles WHERE user_id = employee_id) THEN
                    RAISE EXCEPTION 'No default role for user %', employee_id;
                END IF;
            END IF;
            RETURN NULL;
        END;
        $$
    """)
    op.execute("""
        CREATE CONSTRAINT TRIGGER ensure_role_on_user_insert AFTER INSERT ON users
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ensure_user_role()
    """)
    op.execute("""
        CREATE CONSTRAINT TRIGGER ensure_role_on_assignment_change AFTER DELETE OR UPDATE ON user_roles
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ensure_user_role()
    """)
    op.execute("""
        CREATE FUNCTION prevent_default_role_permission() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
            IF EXISTS (SELECT 1 FROM roles WHERE id = NEW.role_id AND is_default) THEN
                RAISE EXCEPTION 'The default role cannot receive permissions' USING ERRCODE = 'check_violation';
            END IF;
            RETURN NEW;
        END;
        $$
    """)
    op.execute("""
        CREATE TRIGGER prevent_default_role_permission BEFORE INSERT OR UPDATE OF role_id ON role_permissions
        FOR EACH ROW EXECUTE FUNCTION prevent_default_role_permission()
    """)


def downgrade() -> None:
    # Сохраняем роли с правами и убираем только роль «Без прав».
    op.execute("DROP TRIGGER prevent_default_role_permission ON role_permissions")
    op.execute("DROP FUNCTION prevent_default_role_permission()")
    op.execute("DROP TRIGGER ensure_role_on_assignment_change ON user_roles")
    op.execute("DROP TRIGGER ensure_role_on_user_insert ON users")
    op.execute("DROP FUNCTION ensure_user_role()")
    op.drop_constraint("uq_user_roles_user_id", "user_roles", type_="unique")
    op.execute("DELETE FROM roles WHERE is_default")
    op.drop_index("uq_roles_default", table_name="roles")
    op.drop_column("roles", "is_default")
