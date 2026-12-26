"""Release preparation, controlled import and evidence archive CLI."""

import argparse
import csv
import json
from pathlib import Path

from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError

from ..config import Settings
from ..data.database import Database
from ..data.ingestion_csv import InvalidImport
from .evidence import load_bundle, publish_evidence, reconcile, verify_bundle
from .prepare import prepare


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    prep = sub.add_parser("prepare")
    prep.add_argument("--source", type=Path, nargs="+", required=True)
    prep.add_argument("--output", type=Path, required=True)
    prep.add_argument("--dataset", choices=("online-retail", "online-retail-ii"), required=True)
    prep.add_argument("--date-format", choices=("iso", "dmy", "mdy"), required=True)
    prep.add_argument("--scope", choices=("merchandise", "all"), default="merchandise")
    for command in ("verify-bundle", "import", "reconcile"):
        action = sub.add_parser(command)
        action.add_argument("--bundle", type=Path, required=True)
        if command == "reconcile":
            action.add_argument("--evidence", type=Path, required=True)
    args = parser.parse_args(argv)
    database = None
    try:
        if args.command == "prepare":
            result = prepare(args.source, args.output, args.dataset, args.date_format, args.scope)
        elif args.command == "verify-bundle":
            result = verify_bundle(args.bundle)
        else:
            # No public API mutation or inferred remote credentials. Explicit local CLI only.
            settings = Settings()
            if settings.app_env not in ("development", "test") or settings.api_host not in (
                "127.0.0.1",
                "::1",
            ):
                raise ValueError("Use the trusted local development profile")
            if settings.database_url is None or make_url(
                settings.database_url.get_secret_value()
            ).host not in ("localhost", "127.0.0.1", "::1"):
                raise ValueError("Use a local PostgreSQL database")
            database = Database.from_settings(settings)
            if database.readiness() != "ok":
                raise ValueError("Database schema unavailable")
            if args.command == "import":
                result = load_bundle(database, args.bundle)
            else:
                result = reconcile(database, args.bundle)
                publish_evidence(result, args.evidence)
        print(json.dumps(result, ensure_ascii=False, sort_keys=True, indent=2))
        return 0
    except (
        OSError,
        ValueError,
        TypeError,
        KeyError,
        LookupError,
        InvalidImport,
        SQLAlchemyError,
        csv.Error,
    ):
        # Source rows, file paths, credentials and driver diagnostics must not leak.
        print(
            json.dumps(
                {
                    "status": "failed",
                    "code": "RELEASE_VERIFICATION_FAILED",
                    "hint": "Check CSV header/date format, data budgets, bundle integrity, database and model identity.",
                }
            )
        )
        return 1
    finally:
        if database is not None:
            database.close()


if __name__ == "__main__":
    raise SystemExit(main())
