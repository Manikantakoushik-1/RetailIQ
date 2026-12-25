"""Command-line export and offline verification, no server restart needed."""

import argparse
import json
import sys
from pathlib import Path

from .contract import verify


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    create = sub.add_parser("export", help="Export a local dataset to a new directory")
    create.add_argument("--dataset", required=True)
    create.add_argument("--start", required=True)
    create.add_argument("--end", required=True)
    create.add_argument("--output", type=Path, required=True)
    check = sub.add_parser("verify", help="Reconcile a completed export offline")
    check.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.command == "verify":
            result = verify(args.output)
        else:
            from sqlalchemy.engine import make_url

            from ..config import Settings
            from ..data.analytics_contracts import AnalyticsQuery
            from ..data.database import Database
            from ..data.read_service import ReadService
            from .export import export

            settings = Settings()
            if settings.app_env not in ("development", "test") or settings.database_url is None:
                raise ValueError("Use the configured local development or test database")
            url = make_url(settings.database_url.get_secret_value())
            if url.host not in ("localhost", "127.0.0.1", "::1"):
                raise ValueError("Local database host required")
            query = AnalyticsQuery(start=args.start, end=args.end)
            db = Database.from_settings(settings)
            try:
                result = export(ReadService(db), args.dataset, query, args.output)
            finally:
                db.close()
    except Exception as exc:
        # DB/driver diagnostics can contain credentials or source data.
        # Print only a diagnostic class; unit tests and debugger retain the original error.
        print(
            f"[FAIL] BI operation failed ({type(exc).__name__}). Check local configuration, "
            "date range, dataset, model readiness, precision and row budgets, and output path.",
            file=sys.stderr,
        )
        return 1
    print(json.dumps(result, indent=2))
    print(
        "[PASS] Snapshot verified: schema, hashes, relationships, revenue and RFM reconciliation."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
