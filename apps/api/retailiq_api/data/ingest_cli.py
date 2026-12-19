"""Trusted local CSV validation and import. No unauthenticated HTTP writes."""

import argparse
import json
from dataclasses import asdict
from pathlib import Path

from sqlalchemy.exc import SQLAlchemyError

from ..config import Settings
from .database import Database
from .ingestion import import_file
from .ingestion_csv import DatasetSpec, InvalidImport, read_csv


def emit(payload):
    print(json.dumps(payload, ensure_ascii=True, sort_keys=True))


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    validate = sub.add_parser("validate", help="Validate CSV structure and row consistency only")
    validate.add_argument("--file", type=Path, required=True)
    load = sub.add_parser("import", help="Commit a validated CSV to a dataset")
    load.add_argument("--file", type=Path, required=True)
    load.add_argument("--dataset", required=True)
    load.add_argument("--name", required=True)
    load.add_argument("--currency", required=True)
    load.add_argument("--source-timezone", required=True)
    args = parser.parse_args(argv)
    database = None
    try:
        parsed = read_csv(args.file)
        if args.command == "validate":
            emit(
                {
                    "status": "validated",
                    "content_sha256": parsed.digest,
                    "row_count": parsed.row_count,
                    "unique_rows": len(parsed.rows),
                    "duplicate_rows": parsed.duplicate_rows,
                    "database_checked": False,
                }
            )
            return 0
        spec = DatasetSpec(args.dataset, args.name, args.currency, args.source_timezone)
        database = Database.from_settings(Settings())
        if database.readiness() != "ok":
            emit({"status": "failed", "code": "DATABASE_NOT_READY"})
            return 1
        emit(asdict(import_file(database, spec, parsed, args.file.name)))
        return 0
    except InvalidImport as error:
        emit(
            {
                "status": "rejected",
                "invalid_rows_found": error.invalid_rows,
                "issues": [asdict(issue) for issue in error.issues],
                "inserted_rows": 0,
            }
        )
        return 2
    except OSError:
        emit({"status": "failed", "code": "FILE_UNAVAILABLE"})
        return 1
    except (SQLAlchemyError, ValueError):
        # Database driver exceptions may contain SQL or submitted data.
        emit({"status": "failed", "code": "IMPORT_UNAVAILABLE"})
        return 1
    finally:
        if database is not None:
            database.close()


if __name__ == "__main__":
    raise SystemExit(main())
