"""Самостоятельное восстановление пароля по почте."""

import sqlalchemy as sa
from alembic import op

revision = "4291c2a876ef"
down_revision = "717fc427a337"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("password_reset_digest", sa.String(64), nullable=True))
    op.add_column(
        "users", sa.Column("password_reset_requested_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("users", "password_reset_requested_at")
    op.drop_column("users", "password_reset_digest")
