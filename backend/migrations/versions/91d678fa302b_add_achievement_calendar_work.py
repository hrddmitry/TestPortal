"""Хранить незавершённые даты календарных достижений."""

from alembic import op
import sqlalchemy as sa

revision = "91d678fa302b"
down_revision = "85a15f137928"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "achievement_calendar_work",
        sa.Column("due", sa.Date(), primary_key=True),
        sa.Column("rule", sa.String(24), primary_key=True),
    )


def downgrade() -> None:
    op.drop_table("achievement_calendar_work")
