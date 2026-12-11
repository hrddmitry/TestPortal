import unittest
from datetime import date, datetime, timezone
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import patch
from zoneinfo import ZoneInfo

from openpyxl import load_workbook

from backend.modules.achievements.report import grants_xlsx


class AchievementReportTests(unittest.TestCase):
    def test_workbook_keeps_revocations_dates_and_large_rewards(self):
        granted_at = datetime(2026, 12, 10, 22, 30, tzinfo=timezone.utc)
        row = dict(
            user_id=1, recipient="Employee", department="Department", position="Position", achievement_id=3,
            title="=Title", id=4, created_at=granted_at, source="manual", event_key="manual-key", actor_id=2,
            issuer="Manager", revoked_at=granted_at, revoked_by_id=2, revoker="Manager",
            acknowledged_at=None, amount=9_223_372_036_854_775_807, currency_name=None,
            transaction_id=42, notification_comment="=Note",
        )
        with patch("backend.modules.achievements.report.grant_rows") as rows, BytesIO() as output:
            rows.return_value.__enter__.return_value = [SimpleNamespace(**row)]
            grants_xlsx(None, date(2026, 12, 11), date(2026, 12, 11), ZoneInfo("Europe/Astrakhan"), "", output)
            output.seek(0)
            workbook = load_workbook(output)
            try:
                sheet = workbook.active
                self.assertEqual(sheet.freeze_panes, "C2")
                self.assertEqual(sheet.auto_filter.ref, "A1:U2")
                self.assertEqual(sheet["H2"].value, datetime(2026, 12, 11, 2, 30))
                self.assertEqual(sheet["M2"].value, "Отозвано")
                self.assertEqual(sheet["P2"].value, "Manager")
                self.assertEqual(sheet["R2"].value, str(row["amount"]))
                self.assertIsNone(sheet["S2"].value)
                self.assertEqual(sheet["T2"].value, 42)
                self.assertEqual((sheet["U2"].value, sheet["U2"].data_type), ("=Note", "s"))
                self.assertEqual(sheet["F2"].data_type, "s")
            finally:
                workbook.close()
