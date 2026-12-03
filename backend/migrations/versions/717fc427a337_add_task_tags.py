"""Теги заданий."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import ARRAY

revision = "717fc427a337"
down_revision = "e7d0ac614bb2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "tasks_templates", sa.Column("tags", ARRAY(sa.String(40)), server_default="{}", nullable=False),
    )


def downgrade() -> None:
    op.drop_column("tasks_templates", "tags")
