# Backend

FastAPI-приложение находится в `src/backend`, миграции Alembic — в `migrations/`. Настройки загружаются из корневого файла `.env` репозитория; используйте корневой `.env.example`, а не создавайте backend/.env.

Из каталога `backend`:

```powershell
uv sync
uv run alembic upgrade head
uv run uvicorn --app-dir src backend.main:app --host 127.0.0.1 --port 8000 --reload
```

Необязательные модули `groups` и `access` управляются через `ENABLE_GROUPS_MODULE` и `ENABLE_ACCESS_MODULE` в корневом `.env`. Миграции базы данных остаются общей линейной цепочкой Alembic.
