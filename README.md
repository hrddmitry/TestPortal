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

Backend читает переменные из корневого `.env`. `SECRET_KEY` обязателен и должен содержать не менее 32 символов. Справочники отделов и должностей можно отключить переменной `ENABLE_ACCESS_MODULE=false`, кошелёк - `ENABLE_WALLET_MODULE=false`. При ошибке загрузки необязательного модуля приложение записывает её в журнал и запускается без его маршрутов. Авторизация, пользователи, группы и назначения прав составляют обязательную основу.

Подробнее в [технической карте](docs/TECHNICAL.md), [паспорте проекта](docs/PROJECT.md), [дорожной карте](docs/ROADMAP.md), [журнале изменений](docs/LOG.md) и описании [рабочего процесса](docs/WORKFLOW.md).

## Деплой на Vercel

[Портал Production](https://testportal-gilt.vercel.app/) развёрнут в [проекте `hrddmitry/testportal`](https://vercel.com/hrddmitry/testportal) на Vercel. Push в `main` на GitHub запускает деплой Production. Проект собирается из корня репозитория в режиме **Services** на Node.js 24.x и Python 3.14. Настройки маршрутов находятся в `vercel.json`: Vite обслуживает `/`, а FastAPI получает `/api` и `/api/*` с исходным путём запроса. Браузер обращается к API на том же домене. При локальном запуске Vite проксирует `/api/*` на `127.0.0.1:8000`.

FastAPI и Neon Free размещены во Франкфурте (`fra1`). В Production используется перенесённая PostgreSQL в Neon, локальная версия работает со своей базой Docker Compose. Данные в этих базах изменяются независимо. Для Preview нужно отдельно настроить базу или ветку PostgreSQL и ключ JWT.

В проекте включены системные переменные Vercel, в том числе `VERCEL_ENV`. Backend использует следующие переменные:

| Переменная | Значение |
| --- | --- |
| `DATABASE_URL` | Строка подключения к внешней постоянной PostgreSQL. Для работы API используйте endpoint с пулом подключений. Preview подключайте к своей базе или ветке. |
| `SECRET_KEY` | Случайный ключ подписи JWT длиной от 32 символов. Сохраняйте его между деплоями одного окружения, чтобы выданные токены продолжали работать до истечения срока. |
| `ENABLE_ACCESS_MODULE` | Переключатель справочников отделов и должностей. По умолчанию включён. |
| `ENABLE_WALLET_MODULE` | Переключатель справочника валют, кошелька и журнала операций. По умолчанию включён. Перед выпуском примените миграции до `head`. |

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

Миграция `872c05739e4a` добавляет таблицы кошелька. При откате приложения их можно оставить в базе. Откат самой миграции удалит валюты, остатки и операции, поэтому для восстановления данных потребуется резервная копия.

Миграция `3c6b284da7e1` добавляет представления для отчётности и фиксирует отдел и должность для новых операций кошелька. При возврате предыдущей версии приложения оставьте эту миграцию в базе. Откат схемы удалит сохранённый исторический контекст.

### SQL-отчёты

После миграции `3c6b284da7e1` администратор базы может выполнить [`backend/sql/reporting_reader.sql`](backend/sql/reporting_reader.sql). Скрипт создаёт роль без входа `testportal_report_reader` и выдаёт ей только `SELECT` на представления в схеме `reporting`. Назначайте эту роль отдельной учётной записи отчётности без прав на таблицы приложения. Представления содержат имена сотрудников и комментарии к операциям, поэтому выдавайте доступ только тем, кому они нужны для отчётов.

Запрос ниже возвращает движение валюты по сотрудникам и отделам на дату операции. Подставьте нужные границы периода. Верхняя граница в запросе исключается.

```sql
SELECT t.user_id, u.last_name, u.first_name, c.currency_name,
       t.organization_context_captured,
       t.department_id_at_operation, t.department_name_at_operation,
       SUM(t.amount) AS net_amount
FROM reporting.wallet_transactions AS t
JOIN reporting.users AS u USING (user_id)
JOIN reporting.wallet_currencies AS c USING (currency_id)
WHERE t.created_at >= TIMESTAMPTZ '2026-12-01 00:00:00+04'
  AND t.created_at <  TIMESTAMPTZ '2027-01-01 00:00:00+04'
GROUP BY t.user_id, u.last_name, u.first_name, c.currency_name, c.currency_id,
         t.organization_context_captured, t.department_id_at_operation, t.department_name_at_operation
ORDER BY t.user_id, c.currency_name, t.department_id_at_operation;
```

### Проверка деплоя

Локально можно проверить маршрутизацию сервисов командой `vercel dev --local` из корня репозитория при работающей PostgreSQL. Эта команда проверена на Linux. После деплоя убедитесь, что Vercel опубликовал ожидаемый коммит из `main`. Проверьте главную страницу, `/api/health` с `status=ok` и `database=ok`, `/api/modules`, вход и профиль. Запрос к `/api/users` без токена должен возвращать `401`, а неизвестный путь `/api/*` - `404` с ответом API. Для запросов API ожидается `Cache-Control: private, no-store`.

Документация: [Vercel Services](https://vercel.com/docs/services), [FastAPI на Vercel](https://vercel.com/docs/frameworks/backend/fastapi), [PostgreSQL на Vercel](https://vercel.com/docs/postgres).
