"""Ключ повтора создания задания."""

import sqlalchemy as sa
from alembic import op

revision = "71fd4bc882a0"
down_revision = "32c71567b4fa"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("tasks_templates", sa.Column("create_request_id", sa.Uuid(), nullable=True))
    op.add_column("tasks_templates", sa.Column("create_request_hash", sa.String(64), nullable=True))
    op.create_index(
        "uq_tasks_create_request", "tasks_templates", ["created_by_id", "create_request_id"], unique=True,
        postgresql_where=sa.text("create_request_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_tasks_create_request", table_name="tasks_templates")
    op.drop_column("tasks_templates", "create_request_hash")
    op.drop_column("tasks_templates", "create_request_id")
