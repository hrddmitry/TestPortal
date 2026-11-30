# TestPortal

Внутренний портал организации. Backend: FastAPI, SQLAlchemy и PostgreSQL; frontend: React, Vite и TypeScript. Репозиторий публичный: реальные `.env`, пользовательские данные и локальные материалы сюда не добавлять.

## Локальный запуск (Windows / PowerShell)

Требуются Docker Desktop, Python версии из `backend/.python-version`, `uv`, Node.js и npm.

1. В корне скопируйте `.env.example` в `.env`. Сгенерируйте отдельный ключ JWT командой:

   ```powershell
   python -c "import secrets; print(secrets.token_hex(32))"
   ```

   Вставьте результат в `SECRET_KEY` в `.env`. Не используйте этот ключ в продакшене.

2. Запустите PostgreSQL и подготовьте backend:

   ```powershell
   docker compose up -d
   cd backend
   uv sync
   uv run alembic upgrade head
   uv run uvicorn --app-dir src backend.main:app --host 127.0.0.1 --port 8000 --reload
   ```

3. В другом окне PowerShell запустите frontend:

   ```powershell
   cd frontend
   npm ci
   npm run dev
   ```

Откройте `http://localhost:5173`. Backend health check: `http://127.0.0.1:8000/api/health`; интерактивная документация API: `http://127.0.0.1:8000/docs`.

## Конфигурация

Backend читает переменные из корневого `.env`. `SECRET_KEY` обязателен и должен содержать не менее 32 символов. Необязательные бизнес-модули можно отключить переменными `ENABLE_GROUPS_MODULE=false` и `ENABLE_ACCESS_MODULE=false`. Если включённый необязательный модуль не загрузится, приложение записывает ошибку в журнал и запускается без его маршрутов. Авторизация, пользователи и роли пока составляют обязательную основу.

Подробнее: [паспорт проекта](docs/PROJECT.md), [дорожная карта](docs/ROADMAP.md), [журнал изменений](docs/LOG.md), [рабочий процесс](docs/WORKFLOW.md).
