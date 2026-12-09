from pathlib import Path

import certifi
from pydantic import AnyHttpUrl, EmailStr, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import URL, make_url
from sqlalchemy.exc import ArgumentError

ROOT_DIR = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ROOT_DIR / ".env",
        extra="ignore",
        env_ignore_empty=True,
        hide_input_in_errors=True,
    )

    database_dsn: SecretStr | None = Field(default=None, validation_alias="DATABASE_URL")
    postgres_user: str | None = None
    postgres_password: str | None = None
    postgres_db: str | None = None
    postgres_host: str = "127.0.0.1"
    postgres_port: int = 5432
    vercel_env: str | None = None

    secret_key: str
    algorithm: str = "HS256"
    access_token_expire_minutes: int = 30
    enable_access_module: bool = True
    enable_wallet_module: bool = True
    enable_tasks_module: bool = False
    enable_store_module: bool = False
    enable_achievements_module: bool = False
    cron_secret: SecretStr | None = None
    password_reset_origin: AnyHttpUrl | None = None
    smtp_host: str | None = None
    smtp_port: int = Field(default=465, ge=1, le=65535)
    smtp_ssl: bool = True
    smtp_user: str | None = None
    smtp_password: SecretStr | None = None
    smtp_from: EmailStr | None = None

    @model_validator(mode="after")
    def validate_settings(self) -> "Settings":
        if len(self.secret_key) < 32:
            raise ValueError(
                "SECRET_KEY must be at least 32 characters long"
            )
        if self.is_vercel_deployment and self.database_dsn is None:
            raise ValueError("DATABASE_URL is required on Vercel")
        if self.database_dsn is not None:
            self._parse_database_url(self.database_dsn)
        elif not (self.postgres_user and self.postgres_password and self.postgres_db):
            raise ValueError("Set DATABASE_URL or the local PostgreSQL settings")
        origin = self.password_reset_origin
        if origin is not None:
            local = origin.host in {"localhost", "127.0.0.1"} and not self.is_vercel_deployment
            if (
                (origin.scheme != "https" and not local)
                or origin.path not in {None, "/"}
                or any(part is not None for part in (
                    origin.username, origin.password, origin.query, origin.fragment,
                ))
            ):
                raise ValueError("PASSWORD_RESET_ORIGIN must be the portal origin")
        if (self.smtp_user is None) != (self.smtp_password is None):
            raise ValueError("Set SMTP_USER and SMTP_PASSWORD together")
        return self

    @property
    def is_vercel_deployment(self) -> bool:
        return self.vercel_env in {"production", "preview"}

    @property
    def database_url(self) -> URL:
        if self.database_dsn is not None:
            return self._parse_database_url(self.database_dsn)

        return URL.create(
            "postgresql+psycopg",
            username=self.postgres_user,
            password=self.postgres_password,
            host=self.postgres_host,
            port=self.postgres_port,
            database=self.postgres_db,
        )

    def _parse_database_url(self, dsn: SecretStr) -> URL:
        try:
            url = make_url(dsn.get_secret_value())
        except (ArgumentError, ValueError):
            raise ValueError("Invalid PostgreSQL connection URL") from None
        if url.drivername not in {"postgres", "postgresql", "postgresql+psycopg"}:
            raise ValueError("DATABASE_URL must use PostgreSQL")
        if not (url.host and url.database and url.username):
            raise ValueError("DATABASE_URL must contain a host, database and user")
        url = url.set(drivername="postgresql+psycopg")
        if self.is_vercel_deployment:
            url = url.update_query_dict({
                "sslmode": "verify-full",
                "sslrootcert": certifi.where(),
                "connect_timeout": "5",
            })
        return url


settings = Settings()
