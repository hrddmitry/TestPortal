from logging.config import fileConfig

from alembic import context
from sqlalchemy import create_engine, pool

from backend.config import settings
from backend.core.database import Base
import backend.modules.access.models  # noqa: F401
import backend.modules.achievements.models  # noqa: F401
import backend.modules.auth.session_models  # noqa: F401
import backend.modules.groups.models  # noqa: F401
import backend.modules.permissions.models  # noqa: F401
import backend.modules.store.models  # noqa: F401
import backend.modules.tasks.models  # noqa: F401
import backend.modules.users.models  # noqa: F401
import backend.modules.wallet.models  # noqa: F401

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def include_object(obj, name, type_, reflected, compare_to) -> bool:
    # Сохраняем прежние символы валют в БД для совместимости со старой версией портала.
    return not (
        reflected and compare_to is None and type_ == "column"
        and obj.table.name == "wallet_currencies" and name == "icon_symbol"
    )


def run_migrations_offline() -> None:
    url = settings.database_url.render_as_string(hide_password=False)
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connectable = create_engine(settings.database_url, poolclass=pool.NullPool)
    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata, include_object=include_object)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
