"""Назначения доступа пользователям, отделам, должностям и группам."""

import sqlalchemy as sa
from alembic import op

revision = "2d56ff8ab8ea"
down_revision = "994d2b63f5c1"
branch_labels = None
depends_on = None

SUBJECTS = ("users", "departments", "positions", "groups")


def upgrade() -> None:
    for subject in SUBJECTS:
        op.create_table(
            f"section_assignments_{subject}",
            sa.Column("subject_id", sa.Integer(), sa.ForeignKey(f"{subject}.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("key", sa.String(100), primary_key=True),
            sa.Column("value", sa.Integer(), nullable=False),
            sa.CheckConstraint(
                "value BETWEEN 0 AND 2 AND (value != 2 OR strpos(key, '.') = 0)",
                name=f"ck_section_assignments_{subject}_value",
            ),
            comment="Уровни доступа к разделам и дополнительные права",
        )


def downgrade() -> None:
    for subject in reversed(SUBJECTS):
        op.drop_table(f"section_assignments_{subject}")
