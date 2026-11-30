import importlib
import logging
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.config import settings

logger = logging.getLogger(__name__)

app = FastAPI(title="TestPortal API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://127.0.0.1:5173",
        "http://localhost:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

DbSession = Annotated[Session, Depends(get_db)]


@app.get("/api/health")
def health(db: DbSession) -> dict[str, str]:
    try:
        db.execute(text("select 1"))
    except SQLAlchemyError:
        raise HTTPException(status_code=503, detail="Database unavailable")
    return {"status": "ok", "database": "ok"}


# These modules provide the portal's identity and authorization foundation.
for module_path in (
    "backend.modules.auth.router",
    "backend.modules.roles.router",
    "backend.modules.users.router",
):
    app.include_router(importlib.import_module(module_path).router)

# Business modules can be disabled independently. A broken optional module is
# reported in logs and does not prevent the rest of the portal from starting.
OPTIONAL_MODULES = (
    ("groups", settings.enable_groups_module, "backend.modules.groups.router"),
    ("access", settings.enable_access_module, "backend.modules.access.router"),
)

app.state.optional_modules = {}
for module_name, enabled, module_path in OPTIONAL_MODULES:
    if not enabled:
        app.state.optional_modules[module_name] = "disabled"
        logger.info("Optional module '%s' is disabled", module_name)
        continue

    try:
        module_router = importlib.import_module(module_path).router
    except Exception:
        app.state.optional_modules[module_name] = "unavailable"
        logger.exception(
            "Optional module '%s' failed to load; continuing without it",
            module_name,
        )
        continue

    app.include_router(module_router)
    app.state.optional_modules[module_name] = "enabled"

