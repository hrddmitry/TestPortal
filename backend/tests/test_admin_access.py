import unittest
from unittest.mock import Mock, patch

from backend.modules.permissions.section_access import resolve_access
from backend.modules.permissions.sections import ADMIN_RIGHTS, Level
from backend.modules.users.router import can_manage_account


class AdminAccessTests(unittest.TestCase):
    def setUp(self):
        self.db = Mock()
        self.db.execute.return_value.all.return_value = []
        self.actor = Mock(is_active=True, deleted_at=None)

    def access(self, *, rules=None, personal=None, capabilities=None):
        with patch("backend.modules.permissions.section_access._user_rules", return_value=(
            rules or {}, personal or {}, capabilities or {}, {},
        )):
            return resolve_access(self.db, self.actor)

    def test_existing_administrator_keeps_management_access(self):
        rules = {"settings": Level.MANAGE, "groups": Level.MANAGE, "colleagues": Level.MANAGE}
        access = self.access(rules=rules, personal=rules)
        self.assertIn("permissions.manage", access.codes)
        self.assertTrue(ADMIN_RIGHTS.keys() <= access.codes)

    def test_delegation_opens_only_the_assigned_administration_tab(self):
        for code in ("settings.currencies_manage", "settings.groups_manage", "settings.directory_manage"):
            with self.subTest(code=code):
                access = self.access(rules={code: 1})
                self.assertEqual(access.codes & ADMIN_RIGHTS.keys(), {code})
                self.assertEqual(access.levels["settings"], Level.VIEW)
                self.assertNotIn("permissions.manage", access.codes)
                self.assertEqual("settings.groups_view" in access.codes, code == "settings.groups_manage")

    def test_old_group_and_directory_codes_do_not_open_settings_for_non_admins(self):
        access = self.access(rules={"groups": Level.MANAGE}, capabilities={"access.manage": 1})
        self.assertNotIn("settings.groups_view", access.codes)
        self.assertFalse(access.codes & ADMIN_RIGHTS.keys())

    def test_explicit_deny_overrides_implied_currency_access(self):
        rules = {"settings": Level.MANAGE, "settings.currencies_manage": 0, "colleagues.wallet_manage": 0}
        access = self.access(rules=rules, personal=rules)
        self.assertIn("permissions.manage", access.codes)
        self.assertNotIn("settings.currencies_manage", access.codes)
        self.assertNotIn("colleagues.wallet_manage", access.codes)

    def test_account_and_balance_management_still_require_colleagues_access(self):
        access = self.access(rules={"colleagues": Level.DENY, "users.manage": 1, "colleagues.wallet_manage": 1})
        self.assertFalse(access.codes & {"users.manage", "colleagues.wallet_manage", "colleagues.view"})

    def test_existing_personal_account_right_precedes_inherited_admin_assignment(self):
        inherited = {"users.manage": 0}
        self.assertIn("users.manage", self.access(rules=inherited, capabilities={"users.manage": 1}).codes)
        self.assertNotIn("users.manage", self.access(
            rules=inherited, personal=inherited, capabilities={"users.manage": 1},
        ).codes)

    def test_employee_manager_cannot_reset_account_with_other_admin_rights(self):
        target = Mock()
        with patch("backend.modules.users.router.resolve_access", side_effect=[
            Mock(codes={"users.manage"}), Mock(codes={"settings.currencies_manage"}),
        ]):
            self.assertFalse(can_manage_account(self.db, self.actor, target))

        with patch("backend.modules.users.router.resolve_access", side_effect=[
            Mock(codes={"users.manage"}), Mock(codes={"colleagues.view"}),
        ]):
            self.assertTrue(can_manage_account(self.db, self.actor, target))
