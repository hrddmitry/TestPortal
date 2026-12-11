import os
import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch
from uuid import uuid4

from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session

from backend.modules.achievements import rules
from backend.modules.achievements.models import Achievement, CalendarWork, Grant, RuleEvent
from backend.modules.achievements.report import grant_rows
from backend.modules.achievements.router import statistics
from backend.modules.tasks.models import Attempt, TaskEvent, TaskTemplate
from backend.modules.tasks.service import cleanup_batch
from backend.modules.users.models import User


@unittest.skipUnless(os.getenv("TEST_MAINTENANCE_DATABASE_URL"), "Нужна отдельная тестовая PostgreSQL с миграциями")
class MaintenanceTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine(os.environ["TEST_MAINTENANCE_DATABASE_URL"])
        self.addCleanup(engine.dispose)
        connection = engine.connect()
        self.addCleanup(connection.close)
        transaction = connection.begin()
        self.addCleanup(transaction.rollback)
        self.db = Session(connection, join_transaction_mode="create_savepoint")
        self.addCleanup(self.db.close)
        self.due = date(2026, 12, 1)
        self.users = [User(email=f"{uuid4()}@example.test", password_hash="fixture",
                           birthday=self.due.replace(year=2000)) for _ in range(5)]
        self.db.add_all(self.users)
        self.db.flush()

    def definition(self):
        item = Achievement(title="Первый успешный заказ", description="", hint="", comment="", image=b"image",
                           visibility="all", repeatable=False, rule="birthday", rule_since=self.due,
                           creator_id=self.users[0].id, request_id=uuid4(), request_hash="fixture")
        self.db.add(item)
        self.db.flush()
        return item

    def test_calendar_resumes_after_week_without_duplicates(self):
        self.definition()
        today = self.due + timedelta(days=6)
        with patch.object(rules, "CALENDAR_BATCH", 2), patch.object(rules, "monotonic", side_effect=[0, 0, 5]):
            self.assertEqual(rules.enqueue_calendar(self.db, today), 2)
        self.assertIsNotNone(self.db.get(CalendarWork, (self.due, "birthday")))
        later = today + timedelta(days=8)
        self.assertEqual(rules.enqueue_calendar(self.db, later, seconds=60), 3)
        self.assertEqual(rules.enqueue_calendar(self.db, later, seconds=60), 0)
        self.assertCountEqual(self.db.scalars(select(RuleEvent.user_id)).all(), [user.id for user in self.users])

    def test_statistics_and_export_match_words_in_any_order(self):
        item = self.definition()
        self.db.add(Grant(achievement_id=item.id, user_id=self.users[0].id, source="manual",
                          event_key="fixture", notification_text="", notification_comment=""))
        self.db.flush()
        search = "ЗАКАЗ   первый"
        self.assertEqual([row["id"] for row in statistics(self.db, self.users[0], q=search)["items"]], [item.id])
        with grant_rows(self.db, date(2000, 1, 1), date.max, rules.PORTAL_TIME_ZONE, search) as rows:
            self.assertEqual([row.achievement_id for row in rows], [item.id])

    def test_expiry_counts_attempts_per_transaction(self):
        now = datetime.now(timezone.utc)
        task = TaskTemplate(title="Task", created_by_id=self.users[0].id, deadline=now)
        self.db.add(task)
        self.db.flush()
        for user in self.users:
            self.db.add(Attempt(task_id=task.id, user_id=user.id, status="revision", started_at=now, changed_at=now))
        self.db.flush()
        for count in (2, 2, 1, 0):
            self.assertEqual(cleanup_batch(self.db, limit=2)["expired_attempts"], count)
            self.db.commit()
        self.assertEqual(self.db.scalar(select(func.count()).select_from(TaskEvent).where(TaskEvent.kind == "expired")), 5)
