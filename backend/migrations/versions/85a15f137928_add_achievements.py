"""Добавить достижения и выдачу за заказ

Revision ID: 85a15f137928
Revises: 4d82309cd61f
Create Date: 2026-12-09 17:09:43.861235

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '85a15f137928'
down_revision: Union[str, Sequence[str], None] = '4d82309cd61f'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('achievement_manual_batches',
        sa.Column('actor_id', sa.Integer(), nullable=False),
        sa.Column('request_id', sa.Uuid(), nullable=False),
        sa.Column('request_hash', sa.String(length=64), nullable=False),
        sa.Column('issued', sa.Integer(), server_default=sa.text('0'), nullable=False),
        sa.Column('skipped', sa.Integer(), server_default=sa.text('0'), nullable=False),
        sa.ForeignKeyConstraint(['actor_id'], ['users.id'], ),
        sa.PrimaryKeyConstraint('actor_id', 'request_id')
    )
    op.create_table('achievements',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('title', sa.String(length=160), nullable=False),
        sa.Column('description', sa.String(length=2000), nullable=False),
        sa.Column('hint', sa.String(length=2000), nullable=False),
        sa.Column('comment', sa.String(length=2000), nullable=False),
        sa.Column('image', sa.LargeBinary(), nullable=False),
        sa.Column('image_version', sa.Integer(), server_default=sa.text('1'), nullable=False),
        sa.Column('visibility', sa.String(length=8), nullable=False),
        sa.Column('repeatable', sa.Boolean(), nullable=False),
        sa.Column('rule', sa.String(length=24), nullable=True),
        sa.Column('rule_since', sa.Date(), nullable=True),
        sa.Column('currency_id', sa.Integer(), nullable=True),
        sa.Column('amount', sa.BigInteger(), nullable=True),
        sa.Column('version', sa.Integer(), server_default=sa.text('1'), nullable=False),
        sa.Column('archived_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('creator_id', sa.Integer(), nullable=False),
        sa.Column('request_id', sa.Uuid(), nullable=False),
        sa.Column('request_hash', sa.String(length=64), nullable=False),
        sa.CheckConstraint("visibility IN ('all', 'list', 'hidden')", name='ck_achievements_visibility'),
        sa.CheckConstraint(
            "(rule IS NULL AND rule_since IS NULL) OR (rule IS NOT NULL AND rule_since IS NOT NULL AND rule IN "
            "('birthday', 'hired_month', 'hired_year', 'quest_completed', 'quest_created', 'task_completed', 'task_created'))",
            name='ck_achievements_rule',
        ),
        sa.CheckConstraint('(currency_id IS NULL AND amount IS NULL) OR (currency_id IS NOT NULL AND amount IS NOT NULL AND amount > 0)', name='ck_achievements_reward'),
        sa.ForeignKeyConstraint(['creator_id'], ['users.id'], ),
        sa.ForeignKeyConstraint(['currency_id'], ['wallet_currencies.id'], ),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('creator_id', 'request_id', name='uq_achievements_create')
    )
    op.create_table('achievement_grants',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('achievement_id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('actor_id', sa.Integer(), nullable=True),
        sa.Column('source', sa.String(length=24), nullable=False),
        sa.Column('event_key', sa.String(length=120), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('revoked_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('revoked_by_id', sa.Integer(), nullable=True),
        sa.Column('acknowledged_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('notification_text', sa.String(length=2000), nullable=False),
        sa.Column('notification_comment', sa.String(length=2000), nullable=False),
        sa.Column('transaction_id', sa.BigInteger(), nullable=True),
        sa.ForeignKeyConstraint(['achievement_id'], ['achievements.id'], ),
        sa.ForeignKeyConstraint(['actor_id'], ['users.id'], ),
        sa.ForeignKeyConstraint(['revoked_by_id'], ['users.id'], ),
        sa.ForeignKeyConstraint(['transaction_id'], ['wallet_transactions.id'], ),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('source', 'event_key', 'user_id', name='uq_achievement_grant_event'),
        sa.UniqueConstraint('transaction_id')
    )
    op.create_index('ix_achievement_grants_definition', 'achievement_grants', ['achievement_id', 'id'], unique=False)
    op.create_index('ix_achievement_grants_owner', 'achievement_grants', ['user_id', 'achievement_id', 'id'], unique=False)
    op.create_index('ix_achievement_grants_pending', 'achievement_grants', ['user_id', 'id'], unique=False, postgresql_where=sa.text('acknowledged_at IS NULL AND revoked_at IS NULL'))
    op.create_table(
        'achievement_rule_events',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('achievement_id', sa.Integer(), sa.ForeignKey('achievements.id'), nullable=False),
        sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id'), nullable=False),
        sa.Column('rule', sa.String(length=24), nullable=False),
        sa.Column('event_key', sa.String(length=80), nullable=False),
        sa.Column('retry_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('processed_at', sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('achievement_id', 'user_id', 'rule', 'event_key', name='uq_achievement_rule_event'),
    )
    op.create_index(
        'ix_achievement_rule_events_pending', 'achievement_rule_events', ['retry_at', 'id'],
        postgresql_where=sa.text('processed_at IS NULL'),
    )
    op.create_table('achievement_visibility_departments',
        sa.Column('achievement_id', sa.Integer(), nullable=False),
        sa.Column('subject_id', sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(['achievement_id'], ['achievements.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['subject_id'], ['departments.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('achievement_id', 'subject_id')
    )
    op.create_index('ix_achievement_visibility_departments_subject', 'achievement_visibility_departments', ['subject_id', 'achievement_id'], unique=False)
    op.create_table('achievement_visibility_groups',
        sa.Column('achievement_id', sa.Integer(), nullable=False),
        sa.Column('subject_id', sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(['achievement_id'], ['achievements.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['subject_id'], ['groups.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('achievement_id', 'subject_id')
    )
    op.create_index('ix_achievement_visibility_groups_subject', 'achievement_visibility_groups', ['subject_id', 'achievement_id'], unique=False)
    op.create_table('achievement_visibility_positions',
        sa.Column('achievement_id', sa.Integer(), nullable=False),
        sa.Column('subject_id', sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(['achievement_id'], ['achievements.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['subject_id'], ['positions.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('achievement_id', 'subject_id')
    )
    op.create_index('ix_achievement_visibility_positions_subject', 'achievement_visibility_positions', ['subject_id', 'achievement_id'], unique=False)
    op.create_table('achievement_visibility_users',
        sa.Column('achievement_id', sa.Integer(), nullable=False),
        sa.Column('subject_id', sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(['achievement_id'], ['achievements.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['subject_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('achievement_id', 'subject_id')
    )
    op.create_index('ix_achievement_visibility_users_subject', 'achievement_visibility_users', ['subject_id', 'achievement_id'], unique=False)
    op.add_column('store_orders', sa.Column('achievement_id', sa.Integer(), nullable=True))
    op.create_foreign_key('fk_store_order_achievement', 'store_orders', 'achievements', ['achievement_id'], ['id'])
    op.add_column('store_products', sa.Column('achievement_id', sa.Integer(), nullable=True))
    op.create_foreign_key('fk_store_product_achievement', 'store_products', 'achievements', ['achievement_id'], ['id'])


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM achievements) THEN
                RAISE EXCEPTION 'Откат схемы удалит достижения. Отключите модуль и сохраните схему.';
            END IF;
        END;
        $$;
    """)
    op.drop_constraint('fk_store_product_achievement', 'store_products', type_='foreignkey')
    op.drop_column('store_products', 'achievement_id')
    op.drop_constraint('fk_store_order_achievement', 'store_orders', type_='foreignkey')
    op.drop_column('store_orders', 'achievement_id')
    op.drop_index('ix_achievement_visibility_users_subject', table_name='achievement_visibility_users')
    op.drop_table('achievement_visibility_users')
    op.drop_index('ix_achievement_visibility_positions_subject', table_name='achievement_visibility_positions')
    op.drop_table('achievement_visibility_positions')
    op.drop_index('ix_achievement_visibility_groups_subject', table_name='achievement_visibility_groups')
    op.drop_table('achievement_visibility_groups')
    op.drop_index('ix_achievement_visibility_departments_subject', table_name='achievement_visibility_departments')
    op.drop_table('achievement_visibility_departments')
    op.drop_index('ix_achievement_grants_pending', table_name='achievement_grants', postgresql_where=sa.text('acknowledged_at IS NULL AND revoked_at IS NULL'))
    op.drop_index('ix_achievement_grants_owner', table_name='achievement_grants')
    op.drop_index('ix_achievement_grants_definition', table_name='achievement_grants')
    op.drop_table('achievement_grants')
    op.drop_table('achievement_rule_events')
    op.drop_table('achievements')
    op.drop_table('achievement_manual_batches')
