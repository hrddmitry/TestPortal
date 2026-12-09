import importlib
import logging
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import OperationalError, SQLAlchemyError, TimeoutError as DatabaseTimeout
from sqlalchemy.orm import Session

from backend.core.database import get_db
from backend.config import settings

logger = logging.getLogger(__name__)

app = FastAPI(
    title="TestPortal API",
    openapi_url=None if settings.is_vercel_deployment else "/openapi.json",
)

if not settings.is_vercel_deployment:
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


@app.exception_handler(OperationalError)
@app.exception_handler(DatabaseTimeout)
async def unavailable_database(request: Request, error: OperationalError | DatabaseTimeout):
    sqlstate = getattr(getattr(error, "orig", None), "sqlstate", None)
    logger.warning("Ошибка работы с базой на %s (%s)", request.url.path, sqlstate or type(error).__name__)
    return JSONResponse(
        {"detail": "База данных временно недоступна. Повторите попытку."},
        status_code=503,
        headers={"Retry-After": "3"},
    )


@app.middleware("http")
async def prevent_api_caching(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path == "/api" or path.startswith("/api/"):
        response.headers["Cache-Control"] = "private, no-store"
    return response


DbSession = Annotated[Session, Depends(get_db)]


@app.get("/api/health")
def health(db: DbSession) -> dict[str, str]:
    try:
        db.execute(text("select 1"))
    except SQLAlchemyError:
        raise HTTPException(status_code=503, detail="Database unavailable")
    return {"status": "ok", "database": "ok"}


# Эти модули обеспечивают идентификацию и управление доступом портала.
for module_path in (
    "backend.modules.auth.router",
    "backend.modules.groups.router",
    "backend.modules.permissions.assignments",
    "backend.modules.users.router",
):
    app.include_router(importlib.import_module(module_path).router)

# Бизнес-модули отключаются независимо. Ошибка необязательного модуля
# записывается в журнал и не мешает запуску остальной части портала.
OPTIONAL_MODULES = (
    ("access", settings.enable_access_module, "backend.modules.access.router"),
    ("wallet", settings.enable_wallet_module, "backend.modules.wallet.router"),
    ("tasks", settings.enable_tasks_module, "backend.modules.tasks.router"),
    ("store", settings.enable_store_module, "backend.modules.store.router"),
    ("achievements", settings.enable_achievements_module, "backend.modules.achievements.router"),
)

app.state.optional_modules = {}
for module_name, enabled, module_path in OPTIONAL_MODULES:
    if not enabled:
        app.state.optional_modules[module_name] = "disabled"
        logger.info("Optional module '%s' is disabled", module_name)
        continue

    try:
        app.include_router(importlib.import_module(module_path).router)
    except Exception:
        app.state.optional_modules[module_name] = "unavailable"
        logger.exception(
            "Optional module '%s' failed to load; continuing without it",
            module_name,
        )
        continue

    app.state.optional_modules[module_name] = "enabled"


@app.get("/api/modules")
def available_modules() -> dict[str, bool]:
    return {"groups": True} | {
        name: state == "enabled"
        for name, state in app.state.optional_modules.items()
    }

