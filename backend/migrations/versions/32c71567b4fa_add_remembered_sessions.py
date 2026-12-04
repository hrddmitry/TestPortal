"""Сохранённые сессии браузера."""

import sqlalchemy as sa
from alembic import op

revision = "32c71567b4fa"
down_revision = "4291c2a876ef"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "auth_remembered_sessions",
        sa.Column("token_digest", sa.String(64), primary_key=True),
        sa.Column("user_id", sa.Integer, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("password_fingerprint", sa.String(64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_auth_remembered_sessions_user_id", "auth_remembered_sessions", ["user_id"])
    op.create_index("ix_auth_remembered_sessions_expires_at", "auth_remembered_sessions", ["expires_at"])


def downgrade() -> None:
    op.drop_table("auth_remembered_sessions")
