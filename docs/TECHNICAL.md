# Техническая карта TestPortal

Перед правкой найдите точку входа, проверьте, где меняются данные и проверяются права, затем выберите сценарии из раздела [«Что проверить после правки»](#что-проверить-после-правки). Описание продукта и принятые решения находятся в [паспорте проекта](PROJECT.md). Команды запуска и выпуска находятся в [README](../README.md).

## Точки входа и зависимости

Запросы интерфейса проходят через [`apiRequest`](../frontend/src/api.ts) с относительным адресом `/api`. При локальном запуске их проксирует [Vite](../frontend/vite.config.ts), в облаке маршруты описывает [`vercel.json`](../vercel.json). [`main.py`](../backend/src/backend/main.py) регистрирует маршруты FastAPI. [`get_db`](../backend/src/backend/core/database.py) предоставляет сессию SQLAlchemy. Изменения фиксирует вызывающий обработчик или сервис, который открывает транзакцию.

| Область | Где смотреть в backend | Где смотреть в frontend |
| --- | --- | --- |
| Вход, сессия и свой профиль | [`auth/router.py`](../backend/src/backend/modules/auth/router.py) обслуживает `/api/auth/login`, `/api/auth/me`, аватар и пароль. [`auth/dependencies.py`](../backend/src/backend/modules/auth/dependencies.py) извлекает идентификатор из JWT. | [`App.tsx`](../frontend/src/App.tsx) восстанавливает сессию и строит меню. [`api.ts`](../frontend/src/api.ts) хранит токен в `sessionStorage` и обрабатывает `401`. [`ProfilePage.tsx`](../frontend/src/pages/ProfilePage.tsx) редактирует свой профиль. |
| Права и наследование | [`permissions/sections.py`](../backend/src/backend/modules/permissions/sections.py) объявляет разделы и дополнительные права. [`resolve_access`](../backend/src/backend/modules/permissions/section_access.py) вычисляет итоговые права, [`require_permission`](../backend/src/backend/modules/auth/permissions.py) применяет их на сервере. [`assignments.py`](../backend/src/backend/modules/permissions/assignments.py) обслуживает `/api/access-assignments`. | [`PermissionAssignments.tsx`](../frontend/src/modules/access/PermissionAssignments.tsx) редактирует назначения, [`SettingsPage.tsx`](../frontend/src/pages/SettingsPage.tsx) показывает доступные вкладки. |
| Коллеги | [`users/router.py`](../backend/src/backend/modules/users/router.py) разделяет каталог `/api/users/directory` и административные операции `/api/users`. [`users/models.py`](../backend/src/backend/modules/users/models.py) владеет таблицами `users` и `user_avatars`. | [`UsersPage.tsx`](../frontend/src/pages/UsersPage.tsx) показывает список, поиск, профиль коллеги и доступные действия. |
| Группы, отделы и должности | [`groups/router.py`](../backend/src/backend/modules/groups/router.py) обслуживает `/api/groups`, [`groups/crud.py`](../backend/src/backend/modules/groups/crud.py) вычисляет состав групп. [`access/router.py`](../backend/src/backend/modules/access/router.py) обслуживает `/api/access`. | [`GroupsPage.tsx`](../frontend/src/pages/GroupsPage.tsx) и [`AccessDirectory.tsx`](../frontend/src/modules/access/AccessDirectory.tsx) редактируют справочники и состав. |
| Кошелёк | [`wallet/router.py`](../backend/src/backend/modules/wallet/router.py) обслуживает `/api/wallet`. [`wallet/models.py`](../backend/src/backend/modules/wallet/models.py) описывает справочник, остатки и журнал. [`wallet/public_api.py`](../backend/src/backend/modules/wallet/public_api.py) содержит интерфейс для других модулей. | [`App.tsx`](../frontend/src/App.tsx) показывает свои остатки, [`UsersPage.tsx`](../frontend/src/pages/UsersPage.tsx) - остатки коллег. Справочник, ручные операции и история находятся в [`frontend/src/modules/wallet/`](../frontend/src/modules/wallet/). |
| Обрезка изображений | Аватар отправляется отдельным запросом `PUT /api/auth/me/avatar`. Иконка передаётся в поле `icon_png` формы валюты. | [`ImageCropDialog.tsx`](../frontend/src/components/ImageCropDialog.tsx) отвечает за координаты, рамку и предпросмотр. [`profile-avatar.ts`](../frontend/src/pages/profile-avatar.ts) формирует JPEG. [`CurrenciesPage.tsx`](../frontend/src/modules/wallet/CurrenciesPage.tsx) формирует квадратный PNG с прозрачностью. |

### Границы, важные при правках

- **Доступ.** Профиль и меню используют результат серверного расчёта. Порядок наследования — пользователь → должность → отдел → группа → исходный доступ. Среди нескольких групп запрет имеет приоритет. При смене отдела или должности может поменяться членство в автоматических группах. Проверяйте вычислитель прав, а в операциях записи — [`lock_access_changes` и `protect_membership`](../backend/src/backend/modules/auth/membership.py). Доступ к управлению учётной записью, настройкам портала и кошельку коллег проверяется отдельно.
- **Справочники и пользователи.** Таблицы отделов и должностей принадлежат `access`, их внешние ключи хранятся в `users`. Справочники меняют назначения через [`users/public_api.py`](../backend/src/backend/modules/users/public_api.py). `list_assignment_candidates` возвращает кандидатов, `change_assignments` проверяет ожидаемое предыдущее назначение при записи, `clear_assignments` снимает назначения при удалении записи справочника.
- **Необязательные модули.** `ENABLE_ACCESS_MODULE` и `ENABLE_WALLET_MODULE` управляют регистрацией маршрутов и признаками доступности в `GET /api/modules`. Отключение `access` оставляет модели справочников доступными расчёту прав. Группы входят в обязательную систему доступа. Для `wallet` скрываются настройки валют, остатки и история. При изменении флагов проверяйте работу входа, профиля и назначений. Флаги сами по себе не меняют схему.
- **Изоляция кода.** Контракт Import Linter в [`backend/pyproject.toml`](../backend/pyproject.toml) запрещает импорт из `backend.modules` в `backend.core`. Остальные связи пока отслеживаются по точкам входа и проверкам поведения. Для новых связей используйте публичные функции модуля-владельца.

### Контракт кошелька

- `available_currencies(db, purpose)` возвращает опубликованные валюты вне архива с разрешением на указанное использование. Возможные значения `purpose` — `reward`, `store`, `gift`.
- `record_transaction(db, ...)` проверяет валюту и остаток, записывает журнал и обновляет баланс в переданной транзакции. Вызывающий код фиксирует её вместе со своим действием. Повтор с той же парой `(source, operation_key)` и теми же данными возвращает прежнюю операцию. Правило начисления, получателя и момент вызова определяет модуль-источник.
- Остаток хранится по паре `(user_id, currency_id)`, суммы имеют тип PostgreSQL `BIGINT`. API передаёт суммы строками, фронтенд вычисляет их через `BigInt`. Это сохраняет точность выше безопасного диапазона JavaScript `Number`. При первой операции создаётся строка остатка. Блокировка строки защищает от одновременных списаний. Отмена создаёт связанную обратную запись.
- Свои остатки и история доступны активному владельцу. Для остатков и истории коллег и ручных операций нужны `colleagues.view` и одно из прав `permissions.manage` или `colleagues.wallet_manage`. Справочник валют требует `permissions.manage`.

## Конфигурация и схема

| Если меняется | Источник и связанные места |
| --- | --- |
| Параметры подключения | [`config.py`](../backend/src/backend/config.py) читает `DATABASE_URL` или локальные `POSTGRES_*`. Шаблон находится в [`.env.example`](../.env.example). См. также [Compose](../compose.yaml) и [настройки Vercel](../README.md#деплой-на-vercel). |
| JWT и время сессии | `SECRET_KEY`, `ALGORITHM` и `ACCESS_TOKEN_EXPIRE_MINUTES` объявлены в [`config.py`](../backend/src/backend/config.py). Выпуск токена находится в [`auth/security.py`](../backend/src/backend/modules/auth/security.py), проверка - в [`auth/dependencies.py`](../backend/src/backend/modules/auth/dependencies.py). |
| Флаги модулей и окружение | [`config.py`](../backend/src/backend/config.py) объявляет `ENABLE_ACCESS_MODULE`, `ENABLE_WALLET_MODULE` и `VERCEL_ENV`. Сверяйте регистрацию API в [`main.py`](../backend/src/backend/main.py) и видимость экранов в [`App.tsx`](../frontend/src/App.tsx). |
| Версии зависимостей | Backend использует [`pyproject.toml`](../backend/pyproject.toml) и [`uv.lock`](../backend/uv.lock), frontend - [`package.json`](../frontend/package.json) и [`package-lock.json`](../frontend/package-lock.json). |
| Модели PostgreSQL | Миграции находятся в [`backend/migrations/versions/`](../backend/migrations/versions/). Новые модели нужно зарегистрировать в [`migrations/env.py`](../backend/migrations/env.py). Порядок выпуска и ограничения отката описаны в [README](../README.md#миграции-и-выпуск). |

`GET /api/health` проверяет подключение к базе. Совместимость с версией схемы проверяйте через `alembic current` и запрос к затронутому маршруту. Для кошелька таким маршрутом может быть `GET /api/wallet/me` после входа.

## Что проверить после правки

| Область правки | Сценарии |
| --- | --- |
| Сессия, API-клиент, собственный профиль | Вход, перезагрузка страницы, выход, истёкший токен, блокировка неактивного пользователя. Проверить чтение и сохранение профиля, смену пароля и обработку запоздавшего ответа после смены сессии. |
| Права, группы, отделы, должности | Сравнить меню, профиль и прямой запрос к API. Проверить приоритет личного назначения, конфликт двух групп, перевод сотрудника между отделами и должностями, снятие назначения. Отдельно проверить, что менеджер коллег не может сбросить пароль администратора. |
| Кошелёк и коллеги | Проверить три роли — обычный сотрудник, менеджер валют без `users.manage`, администратор. Сравнить верхнюю панель, список коллег и историю. Проверить, что прямой запрос к чужому кошельку отклоняется без права. |
| Операции, журнал и справочник валют | Проверить первое начисление, списание при недостаточном остатке, повтор запроса, повтор с изменённой суммой, одновременные списания и отмену. Сверить остатки до и после в истории, сохранение истории при архивировании и точность большой суммы. |
| Общий обрезчик или загрузка файлов | Проверить оба сценария — круглый предпросмотр и сохранение JPEG-аватара, квадратный предпросмотр и сохранение прозрачного PNG для валюты. Для обоих проверить отмену, повреждённый файл, повторный выбор и узкий экран. |
| Схема, флаги, маршрутизация | На отдельной PostgreSQL проверить обновление схемы, согласованный путь отката и затронутые запросы. Поочерёдно отключить необязательные модули, сверить `/api/modules`, запуск ядра и видимость функций. Для релиза использовать [проверки деплоя](../README.md#проверка-деплоя). |

Для фронтенда из каталога `frontend` используйте `npm run build` и `npm run lint`. Для проверки границ backend из `backend` используйте `uv run --locked lint-imports`. На тестовой базе с применёнными миграциями `uv run --locked alembic check` сравнивает модели со схемой. Сценарии из таблицы описывают проверки для будущих правок. Фактически выполненные проверки фиксируются в [журнале](LOG.md).
