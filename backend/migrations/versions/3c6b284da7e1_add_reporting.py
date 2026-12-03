"""Контекст операций кошелька и представления для SQL-отчётов."""

import sqlalchemy as sa
from alembic import op

revision = "3c6b284da7e1"
down_revision = "872c05739e4a"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("wallet_transactions", sa.Column("department_id_at_operation", sa.Integer()))
    op.add_column("wallet_transactions", sa.Column("department_name_at_operation", sa.Text()))
    op.add_column("wallet_transactions", sa.Column("position_id_at_operation", sa.Integer()))
    op.add_column("wallet_transactions", sa.Column("position_name_at_operation", sa.Text()))
    op.add_column(
        "wallet_transactions",
        sa.Column("organization_context_captured", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_foreign_key(
        "fk_wallet_transaction_department", "wallet_transactions", "departments",
        ["department_id_at_operation"], ["id"],
    )
    op.create_foreign_key(
        "fk_wallet_transaction_position", "wallet_transactions", "positions",
        ["position_id_at_operation"], ["id"],
    )

    # Триггер также фиксирует контекст операций, записанных предыдущей версией приложения при выпуске.
    op.execute("""
        CREATE FUNCTION public.capture_wallet_organization_context() RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
        AS $$
        BEGIN
            SELECT d.id, d.name, p.id, p.name
            INTO NEW.department_id_at_operation, NEW.department_name_at_operation,
                 NEW.position_id_at_operation, NEW.position_name_at_operation
            FROM public.users AS u
            LEFT JOIN public.departments AS d ON d.id = u.department_id AND d.deleted_at IS NULL
            LEFT JOIN public.positions AS p ON p.id = u.position_id AND p.deleted_at IS NULL
            WHERE u.id = NEW.user_id;
            NEW.organization_context_captured := FOUND;
            RETURN NEW;
        END;
        $$
    """)
    op.execute("""
        CREATE TRIGGER capture_wallet_organization_context
        BEFORE INSERT ON public.wallet_transactions
        FOR EACH ROW EXECUTE FUNCTION public.capture_wallet_organization_context()
    """)

    op.execute("CREATE SCHEMA reporting")
    op.execute("""
        CREATE VIEW reporting.users AS
        SELECT u.id AS user_id, u.first_name, u.last_name, u.is_active, u.deleted_at,
               d.id AS current_department_id, d.name AS current_department_name,
               p.id AS current_position_id, p.name AS current_position_name
        FROM public.users AS u
        LEFT JOIN public.departments AS d ON d.id = u.department_id AND d.deleted_at IS NULL
        LEFT JOIN public.positions AS p ON p.id = u.position_id AND p.deleted_at IS NULL
    """)
    op.execute("""
        CREATE VIEW reporting.wallet_currencies AS
        SELECT id AS currency_id, code AS currency_code, name AS currency_name, published, archived_at
        FROM public.wallet_currencies
    """)
    op.execute("""
        CREATE VIEW reporting.wallet_balances AS
        SELECT b.user_id, b.currency_id, b.amount AS balance
        FROM public.wallet_balances AS b
    """)
    op.execute("""
        CREATE VIEW reporting.wallet_transactions AS
        SELECT t.id AS transaction_id, t.user_id, t.actor_id, t.currency_id, t.created_at,
               t.amount, t.balance_before, t.balance_after, t.source, t.operation_key,
               t.comment, t.reversal_of_id, t.organization_context_captured,
               t.department_id_at_operation, t.department_name_at_operation,
               t.position_id_at_operation, t.position_name_at_operation
        FROM public.wallet_transactions AS t
    """)


def downgrade() -> None:
    op.execute("DROP VIEW reporting.wallet_transactions")
    op.execute("DROP VIEW reporting.wallet_balances")
    op.execute("DROP VIEW reporting.wallet_currencies")
    op.execute("DROP VIEW reporting.users")
    op.execute("DROP SCHEMA reporting")
    op.execute("DROP TRIGGER capture_wallet_organization_context ON public.wallet_transactions")
    op.execute("DROP FUNCTION public.capture_wallet_organization_context()")
    op.drop_constraint("fk_wallet_transaction_position", "wallet_transactions", type_="foreignkey")
    op.drop_constraint("fk_wallet_transaction_department", "wallet_transactions", type_="foreignkey")
    op.drop_column("wallet_transactions", "organization_context_captured")
    op.drop_column("wallet_transactions", "position_name_at_operation")
    op.drop_column("wallet_transactions", "position_id_at_operation")
    op.drop_column("wallet_transactions", "department_name_at_operation")
    op.drop_column("wallet_transactions", "department_id_at_operation")
