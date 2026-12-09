import os
from pathlib import Path
import subprocess
import sys
import unittest


ENTRYPOINT = Path(__file__).resolve().parents[1] / "main.py"
MODULES = ("access", "wallet", "tasks", "store", "achievements")

PROBE = """
import importlib
from importlib.metadata import distribution
import runpy
import sys
from unittest.mock import patch

from sqlalchemy.orm import configure_mappers

entrypoint, disabled, broken = sys.argv[1:]
import_module = importlib.import_module

def load_module(name, package=None):
    if broken and name == f"backend.modules.{broken}.router":
        raise ImportError("Тестовый сбой загрузки модуля")
    return import_module(name, package)

original_path = sys.path.copy()
with patch.object(importlib, "import_module", load_module):
    app = runpy.run_path(entrypoint)["app"]

assert distribution("backend").name == "backend"
assert sys.path == original_path

from backend.main import available_modules

routes = app.openapi()["paths"]
configure_mappers()
assert {"/api/health", "/api/auth/login", "/api/auth/me", "/api/groups", "/api/users"} <= routes.keys()
assert available_modules() == {
    "groups": True,
    **{module: module not in {disabled, broken} for module in ("access", "wallet", "tasks", "store", "achievements")},
}
for module, route in {
    "access": "/api/access/departments",
    "wallet": "/api/wallet/me",
    "tasks": "/api/tasks/mine",
    "store": "/api/store/catalog",
    "achievements": "/api/achievements/catalog",
}.items():
    expected_state = "disabled" if module == disabled else "unavailable" if module == broken else "enabled"
    assert app.state.optional_modules[module] == expected_state
    assert (route in routes) == (expected_state == "enabled"), route
    assert (f"backend.modules.{module}.router" in sys.modules) == (expected_state == "enabled")
if "access" in {disabled, broken}:
    assert "backend.modules.access.crud" not in sys.modules
"""


class ModuleStartupTests(unittest.TestCase):
    def test_feature_flags_and_router_failures(self):
        scenarios = [("", "")]
        scenarios.extend((module, "") for module in MODULES)
        scenarios.extend(("", module) for module in MODULES)
        for disabled, broken in scenarios:
            with self.subTest(disabled=disabled, broken=broken):
                environment = {
                    **os.environ,
                    "DATABASE_URL": "postgresql://test:test@127.0.0.1:5432/testportal",
                    "SECRET_KEY": "test-key-for-local-module-startup-only",
                    "VERCEL_ENV": "development",
                    **{f"ENABLE_{module.upper()}_MODULE": str(module != disabled) for module in MODULES},
                }
                environment.pop("PYTHONPATH", None)
                result = subprocess.run(
                    [sys.executable, "-I", "-X", "utf8", "-c", PROBE, str(ENTRYPOINT), disabled, broken],
                    env=environment,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    timeout=30,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
