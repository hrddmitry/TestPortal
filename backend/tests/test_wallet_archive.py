import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from backend.modules.store.router import order_views
from backend.modules.tasks.models import Attempt, TaskFile, TaskTemplate
from backend.modules.tasks.service import reward_icons, serialize_tasks
from backend.modules.wallet import router as wallet
from backend.modules.wallet.models import Balance, Currency, Transaction
from backend.modules.wallet.public_api import (
    available_currency_labels, available_currency_options, currency_labels, reporting_transactions,
)


class WalletArchiveTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        for model in (Currency, Balance, Transaction, TaskFile):
            model.__table__.create(engine)
        self.db = Session(engine)
        self.addCleanup(self.db.close)
        self.now = datetime.now(timezone.utc)
        self.actor = SimpleNamespace(id=1)
        self.db.add_all([
            Currency(id=1, code="live", name="Live", published=True, allow_rewards=True, allow_store=True),
            Currency(id=2, code="old", name="Old", published=True, allow_rewards=True, allow_store=True, archived_at=self.now),
            Balance(user_id=1, currency_id=1, amount=7),
            Balance(user_id=1, currency_id=2, amount=40),
        ])
        self.db.execute(Transaction.__table__.insert(), [
            {"id": index, "user_id": 1, "currency_id": 1 if index <= 2 else 2, "amount": 1,
             "balance_before": 0, "balance_after": 1, "source": "tasks", "operation_key": str(index), "comment": "Reward"}
            for index in range(1, 55)
        ])
        self.db.commit()

    def test_only_administration_sees_archived_currency_and_balance_is_preserved(self):
        current = self.db.get(Currency, 2)
        self.assertEqual([item.id for item in wallet.catalog(self.db, self.actor)], [1, 2])
        self.assertEqual(wallet.own_wallet(self.db, self.actor).balances, {1: "7"})
        with (
            patch.object(wallet, "require_colleague_wallet", return_value=set()),
            patch.object(wallet, "get_colleague_ids", return_value=[1]),
        ):
            result = wallet.colleagues_wallets(self.db, self.actor)
            self.assertEqual([item.id for item in result.currencies], [1])
            self.assertEqual(result.balances, {1: {1: "7"}})
            current.archived_at = None
            current.published = False
            self.db.flush()
            self.assertEqual(wallet.colleagues_wallets(self.db, self.actor).balances, {1: {1: "7", 2: "40"}})

    def test_history_excludes_archive_before_limiting_rows(self):
        result = wallet.own_history(self.db, self.actor)
        self.assertEqual([item.id for item in result.currencies], [1])
        self.assertEqual([item.id for item in result.items], ["2", "1"])
        self.assertIsNone(result.next_before)
        self.assertEqual(wallet.own_history(self.db, self.actor, currency_id=2).items, [])

    def test_reward_shop_and_report_labels_hide_archive(self):
        self.assertEqual(available_currency_labels(self.db, "reward"), {1: "Live"})
        self.assertEqual(available_currency_labels(self.db, "store"), {1: "Live"})
        self.assertEqual(currency_labels(self.db, {1, 2}), {1: "Live"})
        rows = self.db.execute(reporting_transactions("tasks").order_by(Transaction.id)).all()
        self.assertEqual(rows[1].currency_name, "Live")
        self.assertIsNone(rows[2].currency_name)
        self.assertEqual(rows[2].amount, 1)

    def test_currency_options_include_icons_and_exclude_archive(self):
        self.db.get(Currency, 1).icon_image = b"example"
        self.db.flush()
        for purpose in ("reward", "store"):
            self.assertEqual(available_currency_options(self.db, purpose), [
                {"id": 1, "name": "Live", "icon_png": "ZXhhbXBsZQ=="},
            ])
        self.assertEqual(available_currency_options(self.db, "store", currency_ids={2}), [])
        self.assertEqual(available_currency_options(self.db, "store", currency_ids={1})[0]["id"], 1)

    def test_order_keeps_snapshot_and_hides_archived_label(self):
        def order(currency_id):
            return SimpleNamespace(
                id=currency_id, buyer_id=1, product_id=1, product_title="Product",
                quantity=1, currency_id=currency_id, currency_name="Snapshot name",
                unit_price=10, status="fulfilled", created_at=self.now, updated_at=self.now,
                comment="", purchase_notice="",
            )

        with patch("backend.modules.store.router.gallery.gallery_refs", return_value={}):
            active, archived = order_views(self.db, [order(1), order(2)], managed=False)
        self.assertEqual(active.currency_name, "Snapshot name")
        self.assertIsNone(archived.currency_name)
        self.assertEqual((archived.status, archived.total), ("fulfilled", "10"))

    def test_task_hides_archived_reward_and_preserves_editing_configuration(self):
        task = TaskTemplate(id=1, title="Task", description="", version=1, currency_id=2, reward_amount=10)
        self.assertIsNone(serialize_tasks(self.db, [task])[0]["reward"])
        configured = serialize_tasks(self.db, [task], include_unavailable_reward=True)[0]["reward"]
        self.assertEqual(configured, {"currency_id": 2, "name": None, "amount": "10"})

    def test_task_page_returns_one_icon_per_non_archived_reward_currency(self):
        self.db.get(Currency, 1).icon_image = b"live"
        self.db.get(Currency, 2).icon_image = b"old"
        self.db.flush()
        items = [{"reward": {"currency_id": currency_id}} for currency_id in (1, 1, 2)]
        self.assertEqual(reward_icons(self.db, items), {1: "bGl2ZQ=="})

    def test_same_task_shows_each_attempts_reward_in_review(self):
        task = TaskTemplate(id=1, title="Task", description="", version=1, currency_id=1, reward_amount=50)
        attempts = [Attempt(currency_id=1, reward_amount=100), Attempt(), None]
        items = serialize_tasks(self.db, [task] * 3, attempts=attempts)
        self.assertEqual([item["reward"] and item["reward"]["amount"] for item in items], ["100", None, "50"])
