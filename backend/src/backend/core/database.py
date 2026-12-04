from collections.abc import Iterator

from sqlalchemy import create_engine, pool
from sqlalchemy.orm import DeclarativeBase, Session

from backend.config import settings

if settings.is_vercel_deployment:
    engine = create_engine(
        settings.database_url,
        poolclass=pool.NullPool,
        connect_args={"prepare_threshold": None},
    )
else:
    engine = create_engine(settings.database_url, pool_pre_ping=True, pool_timeout=5,
                           connect_args={"connect_timeout": 5})

class Base(DeclarativeBase):
    pass

def get_db() -> Iterator[Session]:
    with Session(engine) as session:
        yield session
