"""Шаблоны заданий."""

import sqlalchemy as sa
from alembic import op

revision = "91dc2de30b4f"
down_revision = "3c6b284da7e1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "tasks_templates",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("description", sa.String(4000), server_default="", nullable=False),
        sa.Column("created_by_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("version", sa.Integer(), server_default=sa.text("1"), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("tasks_templates")
