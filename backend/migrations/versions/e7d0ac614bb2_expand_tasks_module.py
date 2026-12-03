"""Назначения, выполнение, история и вложения заданий."""

from alembic import op
import sqlalchemy as sa


revision = "e7d0ac614bb2"
down_revision = "91dc2de30b4f"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('tasks_attempts',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('task_id', sa.Integer(), nullable=False),
    sa.Column('user_id', sa.Integer(), nullable=False),
    sa.Column('status', sa.String(length=16), nullable=False),
    sa.Column('started_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('changed_at', sa.DateTime(timezone=True), nullable=False),
    sa.Column('approved_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('currency_id', sa.Integer(), nullable=True),
    sa.Column('reward_amount', sa.BigInteger(), nullable=True),
    sa.Column('wallet_transaction_id', sa.BigInteger(), nullable=True),
    sa.CheckConstraint("status IN ('in_progress','in_review','revision','approved','failed','abandoned','expired')", name='ck_tasks_attempt_status'),
    sa.ForeignKeyConstraint(['currency_id'], ['wallet_currencies.id'], ),
    sa.ForeignKeyConstraint(['task_id'], ['tasks_templates.id'], ),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
    sa.ForeignKeyConstraint(['wallet_transaction_id'], ['wallet_transactions.id'], ),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('wallet_transaction_id')
    )
    op.create_index('ix_tasks_attempt_status', 'tasks_attempts', ['status', 'id'], unique=False)
    op.create_index('ix_tasks_attempt_user', 'tasks_attempts', ['user_id', 'task_id', 'id'], unique=False)
    op.create_index('uq_tasks_one_open_attempt', 'tasks_attempts', ['task_id', 'user_id'], unique=True, postgresql_where=sa.text("status IN ('in_progress','in_review','revision')"))
    op.create_table('tasks_audience_departments',
    sa.Column('task_id', sa.Integer(), nullable=False),
    sa.Column('subject_id', sa.Integer(), nullable=False),
    sa.ForeignKeyConstraint(['subject_id'], ['departments.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['task_id'], ['tasks_templates.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('task_id', 'subject_id')
    )
    op.create_index('ix_tasks_audience_departments_subject', 'tasks_audience_departments', ['subject_id', 'task_id'], unique=False)
    op.create_table('tasks_audience_groups',
    sa.Column('task_id', sa.Integer(), nullable=False),
    sa.Column('subject_id', sa.Integer(), nullable=False),
    sa.ForeignKeyConstraint(['subject_id'], ['groups.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['task_id'], ['tasks_templates.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('task_id', 'subject_id')
    )
    op.create_index('ix_tasks_audience_groups_subject', 'tasks_audience_groups', ['subject_id', 'task_id'], unique=False)
    op.create_table('tasks_audience_positions',
    sa.Column('task_id', sa.Integer(), nullable=False),
    sa.Column('subject_id', sa.Integer(), nullable=False),
    sa.ForeignKeyConstraint(['subject_id'], ['positions.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['task_id'], ['tasks_templates.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('task_id', 'subject_id')
    )
    op.create_index('ix_tasks_audience_positions_subject', 'tasks_audience_positions', ['subject_id', 'task_id'], unique=False)
    op.create_table('tasks_audience_users',
    sa.Column('task_id', sa.Integer(), nullable=False),
    sa.Column('subject_id', sa.Integer(), nullable=False),
    sa.ForeignKeyConstraint(['subject_id'], ['users.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['task_id'], ['tasks_templates.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('task_id', 'subject_id')
    )
    op.create_index('ix_tasks_audience_users_subject', 'tasks_audience_users', ['subject_id', 'task_id'], unique=False)
    op.create_table('tasks_events',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('attempt_id', sa.Integer(), nullable=False),
    sa.Column('actor_id', sa.Integer(), nullable=True),
    sa.Column('kind', sa.String(length=16), nullable=False),
    sa.Column('comment', sa.String(length=12000), server_default='', nullable=False),
    sa.Column('occurred_at', sa.DateTime(timezone=True), nullable=False),
    sa.ForeignKeyConstraint(['actor_id'], ['users.id'], ),
    sa.ForeignKeyConstraint(['attempt_id'], ['tasks_attempts.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_tasks_events_attempt_id'), 'tasks_events', ['attempt_id'], unique=False)
    op.create_table('tasks_files',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('task_id', sa.Integer(), nullable=False),
    sa.Column('event_id', sa.Integer(), nullable=True),
    sa.Column('kind', sa.String(length=12), nullable=False),
    sa.Column('name', sa.String(length=255), nullable=False),
    sa.Column('size', sa.Integer(), nullable=False),
    sa.Column('mime', sa.String(length=40), nullable=False),
    sa.Column('expires_at', sa.DateTime(timezone=True), nullable=True),
    sa.Column('content', sa.LargeBinary(), nullable=True),
    sa.CheckConstraint("(kind = 'submission' AND event_id IS NOT NULL AND expires_at IS NOT NULL) OR (kind IN ('cover', 'material') AND event_id IS NULL AND expires_at IS NULL)", name='ck_tasks_file_kind'),
    sa.ForeignKeyConstraint(['event_id'], ['tasks_events.id'], ),
    sa.ForeignKeyConstraint(['task_id'], ['tasks_templates.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_tasks_file_expiry', 'tasks_files', ['expires_at'], unique=False, postgresql_where=sa.text('content IS NOT NULL'))
    op.create_index(op.f('ix_tasks_files_event_id'), 'tasks_files', ['event_id'], unique=False)
    op.create_index(op.f('ix_tasks_files_task_id'), 'tasks_files', ['task_id'], unique=False)
    op.create_index('uq_tasks_cover', 'tasks_files', ['task_id'], unique=True, postgresql_where=sa.text("kind = 'cover'"))
    op.add_column('tasks_templates', sa.Column('published', sa.Boolean(), server_default=sa.text('false'), nullable=False))
    op.add_column('tasks_templates', sa.Column('archived_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('tasks_templates', sa.Column('deadline', sa.DateTime(timezone=True), nullable=True))
    op.add_column('tasks_templates', sa.Column('responsible_id', sa.Integer(), nullable=True))
    op.add_column('tasks_templates', sa.Column('all_users', sa.Boolean(), server_default=sa.text('false'), nullable=False))
    op.add_column('tasks_templates', sa.Column('repeatable', sa.Boolean(), server_default=sa.text('false'), nullable=False))
    op.add_column('tasks_templates', sa.Column('cooldown_value', sa.Integer(), nullable=True))
    op.add_column('tasks_templates', sa.Column('cooldown_unit', sa.String(length=5), nullable=True))
    op.add_column('tasks_templates', sa.Column('currency_id', sa.Integer(), nullable=True))
    op.add_column('tasks_templates', sa.Column('reward_amount', sa.BigInteger(), nullable=True))
    op.create_foreign_key('fk_tasks_responsible', 'tasks_templates', 'users', ['responsible_id'], ['id'])
    op.create_foreign_key('fk_tasks_currency', 'tasks_templates', 'wallet_currencies', ['currency_id'], ['id'])


def downgrade() -> None:
    op.drop_constraint('fk_tasks_currency', 'tasks_templates', type_='foreignkey')
    op.drop_constraint('fk_tasks_responsible', 'tasks_templates', type_='foreignkey')
    op.drop_column('tasks_templates', 'reward_amount')
    op.drop_column('tasks_templates', 'currency_id')
    op.drop_column('tasks_templates', 'cooldown_unit')
    op.drop_column('tasks_templates', 'cooldown_value')
    op.drop_column('tasks_templates', 'repeatable')
    op.drop_column('tasks_templates', 'all_users')
    op.drop_column('tasks_templates', 'responsible_id')
    op.drop_column('tasks_templates', 'deadline')
    op.drop_column('tasks_templates', 'archived_at')
    op.drop_column('tasks_templates', 'published')
    op.drop_index('uq_tasks_cover', table_name='tasks_files', postgresql_where=sa.text("kind = 'cover'"))
    op.drop_index(op.f('ix_tasks_files_task_id'), table_name='tasks_files')
    op.drop_index(op.f('ix_tasks_files_event_id'), table_name='tasks_files')
    op.drop_index('ix_tasks_file_expiry', table_name='tasks_files', postgresql_where=sa.text('content IS NOT NULL'))
    op.drop_table('tasks_files')
    op.drop_index(op.f('ix_tasks_events_attempt_id'), table_name='tasks_events')
    op.drop_table('tasks_events')
    op.drop_index('ix_tasks_audience_users_subject', table_name='tasks_audience_users')
    op.drop_table('tasks_audience_users')
    op.drop_index('ix_tasks_audience_positions_subject', table_name='tasks_audience_positions')
    op.drop_table('tasks_audience_positions')
    op.drop_index('ix_tasks_audience_groups_subject', table_name='tasks_audience_groups')
    op.drop_table('tasks_audience_groups')
    op.drop_index('ix_tasks_audience_departments_subject', table_name='tasks_audience_departments')
    op.drop_table('tasks_audience_departments')
    op.drop_index('uq_tasks_one_open_attempt', table_name='tasks_attempts', postgresql_where=sa.text("status IN ('in_progress','in_review','revision')"))
    op.drop_index('ix_tasks_attempt_user', table_name='tasks_attempts')
    op.drop_index('ix_tasks_attempt_status', table_name='tasks_attempts')
    op.drop_table('tasks_attempts')
