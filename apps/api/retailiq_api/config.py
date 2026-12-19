from pathlib import Path
from typing import Literal

from pydantic import AnyHttpUrl, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError

ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(ROOT / "infra/data/.env.data", ROOT / ".env"),
        env_file_encoding="utf-8-sig",
        extra="ignore",
        populate_by_name=True,
        hide_input_in_errors=True,
    )

    app_name: str = Field(default="RetailIQ", min_length=1)
    app_env: Literal["development", "test", "staging", "production"] = "development"
    app_debug: bool = False
    app_version: str = "0.1.0"
    api_host: str = "127.0.0.1"
    api_port: int = Field(default=8001, ge=1, le=65535)
    api_prefix: Literal["/api/v1"] = "/api/v1"
    frontend_url: AnyHttpUrl = AnyHttpUrl("http://localhost:5174")

    database_url: SecretStr | None = Field(default=None, validation_alias="RETAILIQ_DATABASE_URL")
    db_pool_size: int = Field(default=5, ge=1, le=50)
    db_max_overflow: int = Field(default=5, ge=0, le=50)
    db_pool_timeout_seconds: int = Field(default=3, ge=1, le=30)
    db_connect_timeout_seconds: int = Field(default=3, ge=1, le=30)
    db_statement_timeout_ms: int = Field(default=3000, ge=100, le=120000)

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: SecretStr | None) -> SecretStr | None:
        if value is None:
            return None
        try:
            url = make_url(value.get_secret_value())
        except (ArgumentError, ValueError):
            raise ValueError("Invalid RETAILIQ_DATABASE_URL") from None
        if (
            url.drivername != "postgresql+psycopg"
            or not url.host
            or not url.database
            or not url.username
            or not url.password
            or set(url.query) - {"sslmode"}
            or url.port is not None
            and not 1 <= url.port <= 65535
        ):
            raise ValueError("Use a PostgreSQL psycopg URL with host, database, user and password")
        if "sslmode" in url.query and url.query["sslmode"] not in (
            "disable",
            "allow",
            "prefer",
            "require",
            "verify-ca",
            "verify-full",
        ):
            raise ValueError("Invalid PostgreSQL sslmode")
        return value

    @field_validator("frontend_url")
    @classmethod
    def validate_origin(cls, value: AnyHttpUrl) -> AnyHttpUrl:
        if value.path not in (None, "", "/") or any(
            part is not None
            for part in (value.query, value.fragment, value.username, value.password)
        ):
            raise ValueError("FRONTEND_URL must be a browser origin, not a full URL")
        return value

    @model_validator(mode="after")
    def protect_production(self):
        if self.app_env in ("staging", "production"):
            if self.app_debug:
                raise ValueError("Debug logging is disabled outside development/test")
            if self.frontend_url.scheme != "https":
                raise ValueError("FRONTEND_URL must use HTTPS in staging/production")
            if self.database_url is None:
                raise ValueError("A database URL is required in staging/production")
            url = make_url(self.database_url.get_secret_value())
            if url.query.get("sslmode") != "verify-full":
                raise ValueError("PostgreSQL sslmode=verify-full is required in staging/production")
        return self

    @property
    def frontend_origin(self) -> str:
        return str(self.frontend_url).rstrip("/")
