"""Добавить правила автоматического участия по отделам и должностям.

Revision ID: 994d2b63f5c1
Revises: 8d3f0b4a1c72
"""

import sqlalchemy as sa
from alembic import op


revision = "994d2b63f5c1"
down_revision = "8d3f0b4a1c72"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "group_departments",
        sa.Column("group_id", sa.Integer(), sa.ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
        sa.Column(
            "department_id", sa.Integer(), sa.ForeignKey("departments.id", ondelete="CASCADE"), primary_key=True
        ),
    )
    op.create_table(
        "group_positions",
        sa.Column("group_id", sa.Integer(), sa.ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("position_id", sa.Integer(), sa.ForeignKey("positions.id", ondelete="CASCADE"), primary_key=True),
    )


def downgrade() -> None:
    op.drop_table("group_positions")
    op.drop_table("group_departments")
