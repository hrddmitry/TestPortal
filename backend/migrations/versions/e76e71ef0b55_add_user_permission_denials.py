"""Добавить личные запреты, сохранив существующие прямые разрешения.

Revision ID: e76e71ef0b55
Revises: c4ee1f4cf01d
"""

from alembic import op
import sqlalchemy as sa


revision = "e76e71ef0b55"
down_revision = "c4ee1f4cf01d"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "user_permission_denials",
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
            comment="Пользователь",
        ),
        sa.Column(
            "permission_id",
            sa.Integer(),
            sa.ForeignKey("permissions.id", ondelete="CASCADE"),
            primary_key=True,
            comment="Право",
        ),
        comment="Права, запрещённые пользователям напрямую",
    )


def downgrade() -> None:
    op.drop_table("user_permission_denials")
