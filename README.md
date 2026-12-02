# TestPortal

Внутренний портал организации. Backend: FastAPI, SQLAlchemy и PostgreSQL; frontend: React, Vite и TypeScript. Репозиторий публичный: реальные `.env`, пользовательские данные и локальные материалы сюда не добавлять.

## Локальный запуск (Windows / PowerShell)

Требуются Docker Desktop, Python версии из `backend/.python-version`, `uv`, Node.js и npm.
Если уже используете Python 3.15, его можно оставить для локальной разработки с флагом `--python 3.15` у `uv sync` и `uv run`.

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

Backend читает переменные из корневого `.env`. `SECRET_KEY` обязателен и должен содержать не менее 32 символов. Необязательные бизнес-модули можно отключить переменными `ENABLE_GROUPS_MODULE=false` и `ENABLE_ACCESS_MODULE=false`. Если включённый необязательный модуль не загрузится, приложение записывает ошибку в журнал и запускается без его маршрутов. Авторизация, пользователи и назначения прав составляют обязательную основу.

Подробнее: [паспорт проекта](docs/PROJECT.md), [дорожная карта](docs/ROADMAP.md), [журнал изменений](docs/LOG.md), [рабочий процесс](docs/WORKFLOW.md).

## Деплой на Vercel

[Портал Production](https://testportal-gilt.vercel.app/) развёрнут в [проекте `hrddmitry/testportal`](https://vercel.com/hrddmitry/testportal) на Vercel. Push в `main` на GitHub запускает деплой Production. Проект собирается из корня репозитория в режиме **Services** на Node.js 24.x и Python 3.14. Настройки маршрутов находятся в `vercel.json`: Vite обслуживает `/`, а FastAPI получает `/api` и `/api/*` с исходным путём запроса. Браузер обращается к API на том же домене. При локальном запуске Vite проксирует `/api/*` на `127.0.0.1:8000`.

FastAPI и Neon Free размещены во Франкфурте (`fra1`). В Production используется перенесённая PostgreSQL в Neon, локальная версия работает со своей базой Docker Compose. Данные в этих базах изменяются независимо. Для Preview нужно отдельно настроить базу или ветку PostgreSQL и ключ JWT.

В проекте включены системные переменные Vercel, в том числе `VERCEL_ENV`. Backend использует следующие переменные:

| Переменная | Значение |
| --- | --- |
| `DATABASE_URL` | Строка подключения к внешней постоянной PostgreSQL. Для работы API используйте endpoint с пулом подключений. Preview подключайте к своей базе или ветке. |
| `SECRET_KEY` | Случайный ключ подписи JWT длиной от 32 символов. Сохраняйте его между деплоями одного окружения, чтобы выданные токены продолжали работать до истечения срока. |
| `ENABLE_GROUPS_MODULE`, `ENABLE_ACCESS_MODULE` | Необязательные переключатели бизнес-модулей. По умолчанию оба включены. |

Backend в Preview и Production проверяет сертификат и имя сервера PostgreSQL с набором корневых сертификатов `certifi`. Храните `DATABASE_URL` и `SECRET_KEY` в секретах Vercel. Переменные с префиксом `VITE_` попадают в клиентскую сборку и для секретов не подходят. Swagger и OpenAPI доступны при локальном запуске backend и выключены в облаке.

### Миграции и выпуск

При деплоях Production подключается к той же Neon PostgreSQL. Для выпуска с изменением схемы сначала проверьте миграции на копии и сделайте резервную копию. Согласуйте порядок миграции и push в `main` с учётом совместимости текущей версии приложения с новой схемой.

Alembic запускается отдельно от сборки и запросов. В окружении доверенного терминала или процесса выпуска задайте `SECRET_KEY` и прямую строку подключения к нужной базе как `DATABASE_URL`. Для подключения с системным хранилищем сертификатов укажите параметры `sslmode=verify-full&sslrootcert=system`. Учётной записи для миграций нужны права на изменение схемы. Из каталога `backend` выполните:

```powershell
uv sync --locked
uv run --locked alembic upgrade head
uv run --locked alembic current
```

Для новой базы без пользователей выполните `uv run --locked python -m backend.bootstrap_admin` из `backend`. Команда считывает пароль без вывода в терминал и выдаёт первому администратору права напрямую. При переносе существующей базы учётные записи и назначения восстанавливаются вместе с остальными данными.

Миграция `5ca901f28de3` переносит действующие права сотрудников и удаляет таблицы ролей. Для отката этой миграции нужна резервная копия базы, созданная до обновления.

### Проверка деплоя

Локально можно проверить маршрутизацию сервисов командой `vercel dev --local` из корня репозитория при работающей PostgreSQL. Эта команда проверена на Linux. После деплоя убедитесь, что Vercel опубликовал ожидаемый коммит из `main`. Проверьте главную страницу, `/api/health` с `status=ok` и `database=ok`, `/api/modules`, вход и профиль. Запрос к `/api/users` без токена должен возвращать `401`, а неизвестный путь `/api/*` - `404` с ответом API. Для запросов API ожидается `Cache-Control: private, no-store`.

Документация: [Vercel Services](https://vercel.com/docs/services), [FastAPI на Vercel](https://vercel.com/docs/frameworks/backend/fastapi), [PostgreSQL на Vercel](https://vercel.com/docs/postgres).
