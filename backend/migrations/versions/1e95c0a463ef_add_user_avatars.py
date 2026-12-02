"""Хранение загруженных аватаров пользователей."""

import sqlalchemy as sa
from alembic import op

revision = "1e95c0a463ef"
down_revision = "5ca901f28de3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_avatars",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("image", sa.LargeBinary(), nullable=False),
        comment="Загруженные аватары пользователей в формате JPEG",
    )


def downgrade() -> None:
    op.drop_table("user_avatars")
