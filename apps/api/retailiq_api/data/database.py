from collections.abc import Iterator
from contextlib import contextmanager
from typing import Literal

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from ..config import Settings

EXPECTED_REVISION = "0001_data_foundation"
DatabaseCheck = Literal["ok", "unavailable", "schema_not_ready"]


class Database:
    """One bounded, synchronous SQLAlchemy pool per process."""

    def __init__(self, engine: Engine):
        self.engine = engine
        self.sessions = sessionmaker(bind=engine, expire_on_commit=False)

    @classmethod
    def from_settings(cls, settings: Settings) -> "Database":
        if settings.database_url is None:
            raise ValueError("Database URL is not configured")
        engine = create_engine(
            make_url(settings.database_url.get_secret_value()),
            pool_size=settings.db_pool_size,
            max_overflow=settings.db_max_overflow,
            pool_timeout=settings.db_pool_timeout_seconds,
            pool_pre_ping=True,
            pool_recycle=1800,
            hide_parameters=True,
            connect_args={
                "connect_timeout": settings.db_connect_timeout_seconds,
                "options": f"-c statement_timeout={settings.db_statement_timeout_ms}",
                "application_name": "retailiq-api",
            },
        )
        return cls(engine)

    @contextmanager
    def session(self) -> Iterator[Session]:
        """Callers own commit boundaries. Closing rolls back any unfinished work."""
        with self.sessions() as session:
            yield session

    def readiness(self) -> DatabaseCheck:
        try:
            with self.engine.connect() as connection:
                exists = connection.scalar(text("SELECT to_regclass('alembic_version')"))
                if exists is None:
                    return "schema_not_ready"
                revisions = connection.execute(text("SELECT version_num FROM alembic_version"))
                return (
                    "ok" if revisions.scalars().all() == [EXPECTED_REVISION] else "schema_not_ready"
                )
        except SQLAlchemyError:
            # Health responses never include credentials, query parameters, or driver diagnostics.
            return "unavailable"

    def close(self) -> None:
        self.engine.dispose()
