"""Migration and least-privileged runtime role setup."""

import os
import re
import subprocess
import sys

import psycopg
from psycopg import sql
from sqlalchemy.engine import make_url


def provision():
    url = make_url(os.environ["RETAILIQ_DATABASE_URL"])
    password = os.environ["RETAILIQ_READER_PASSWORD"]
    if url.database != "retailiq_deploy" or url.username != "retailiq_owner":
        raise RuntimeError("Refusing to provision a non-deployment database")
    if not re.fullmatch(r"[a-f0-9]{64}", password):
        raise RuntimeError("Invalid reader password configuration")
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], check=True)
    with psycopg.connect(
        url.set(drivername="postgresql").render_as_string(hide_password=False)
    ) as connection:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1 FROM pg_roles WHERE rolname = 'retailiq_reader'")
            operation = "ALTER" if cursor.fetchone() else "CREATE"
            cursor.execute(
                sql.SQL(
                    operation
                    + " ROLE retailiq_reader LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD {}"
                ).format(sql.Literal(password))
            )
            cursor.execute("REVOKE CREATE ON SCHEMA public FROM PUBLIC")
            cursor.execute("REVOKE TEMP ON DATABASE retailiq_deploy FROM PUBLIC")
            cursor.execute(
                "GRANT CONNECT ON DATABASE retailiq_deploy TO retailiq_reader"
            )
            cursor.execute("GRANT USAGE ON SCHEMA public TO retailiq_reader")
            cursor.execute(
                "GRANT SELECT ON ALL TABLES IN SCHEMA public TO retailiq_reader"
            )
            cursor.execute(
                "ALTER DEFAULT PRIVILEGES FOR ROLE retailiq_owner IN SCHEMA public GRANT SELECT ON TABLES TO retailiq_reader"
            )
            cursor.execute(
                "ALTER ROLE retailiq_reader SET default_transaction_read_only = on"
            )
    print("Migration and read-only role provisioned.")


if __name__ == "__main__":
    provision()
