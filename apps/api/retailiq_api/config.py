from pathlib import Path
from typing import Literal

from pydantic import AnyHttpUrl, Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ROOT / ".env", env_file_encoding="utf-8-sig", extra="ignore"
    )

    app_name: str = Field(default="RetailIQ", min_length=1)
    app_env: Literal["development", "test", "staging", "production"] = "development"
    app_debug: bool = False
    app_version: str = "0.1.0"
    api_host: str = "127.0.0.1"
    api_port: int = Field(default=8001, ge=1, le=65535)
    api_prefix: Literal["/api/v1"] = "/api/v1"
    frontend_url: AnyHttpUrl = AnyHttpUrl("http://localhost:5174")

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
        return self

    @property
    def frontend_origin(self) -> str:
        return str(self.frontend_url).rstrip("/")
