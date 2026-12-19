from sqlalchemy import create_engine
from sqlalchemy.engine import Connection, make_url
from sqlalchemy.pool import NullPool

from alembic import context
from retailiq_api.config import Settings
from retailiq_api.data.models import Base

config = context.config
target_metadata = Base.metadata


def database_url():
    settings = Settings()
    if settings.database_url is None:
        raise RuntimeError("Configure RETAILIQ_DATABASE_URL before running migrations")
    return make_url(settings.database_url.get_secret_value()), settings.db_connect_timeout_seconds


def run_migrations_offline() -> None:
    url, _ = database_url()
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
        compare_server_default=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def migrate(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        compare_type=True,
        compare_server_default=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    # Integration tests supply a connection scoped to an isolated temporary schema.
    provided = config.attributes.get("connection")
    if provided is not None:
        migrate(provided)
        return
    url, timeout = database_url()
    engine = create_engine(
        url,
        poolclass=NullPool,
        hide_parameters=True,
        connect_args={"connect_timeout": timeout, "application_name": "retailiq-migrations"},
    )
    try:
        with engine.connect() as connection:
            migrate(connection)
    finally:
        engine.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
