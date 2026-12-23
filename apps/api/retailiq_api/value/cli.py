"""Trusted local training. No HTTP mutation or automatic activation."""

import argparse
import json
from datetime import date

from sqlalchemy.exc import SQLAlchemyError

from ..config import Settings
from ..data.database import Database
from ..ml.model import TrainingPlan
from ..ml.workflow import DEMO_PLAN, DEMO_SLUG, seed_demo
from .registry import publish
from .workflow import train_dataset


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    demo = sub.add_parser("demo")
    demo.add_argument("--activate", action="store_true")
    fit = sub.add_parser("train")
    fit.add_argument("--dataset", required=True)
    for flag in ("train", "validation", "test", "observed-through"):
        fit.add_argument(f"--{flag}", type=date.fromisoformat, required=True)
    fit.add_argument("--lookback", type=int, default=60)
    fit.add_argument("--horizon", type=int, default=30)
    fit.add_argument("--data-kind", choices=("synthetic", "observed"), required=True)
    fit.add_argument("--activate", action="store_true")
    args = parser.parse_args(argv)
    database = None
    try:
        database = Database.from_settings(Settings())
        if database.readiness() != "ok":
            raise ValueError("Database not ready")
        if args.command == "demo":
            seed_demo(database)
            slug, plan = DEMO_SLUG, DEMO_PLAN
        else:
            slug = args.dataset
            plan = TrainingPlan(
                train=args.train,
                validation=args.validation,
                test=args.test,
                observed_through=args.observed_through,
                lookback=args.lookback,
                horizon=args.horizon,
                data_kind=args.data_kind,
            )
        model = train_dataset(database, slug, plan)
        mid = publish(model, activate=args.activate)
        print(
            json.dumps(
                {
                    "model_id": mid,
                    "activated": args.activate,
                    "dataset": slug,
                    "data_kind": plan.data_kind,
                    "validation": model.validation.model_dump(),
                    "test": model.test.model_dump(),
                }
            )
        )
        return 0
    except (ValueError, LookupError, OSError, SQLAlchemyError):
        print(
            json.dumps(
                {
                    "status": "failed",
                    "code": "TRAINING_UNAVAILABLE",
                    "hint": "Check dataset, chronology, observation coverage, cohort sizes/classes and local registry.",
                }
            )
        )
        return 1
    finally:
        if database is not None:
            database.close()


if __name__ == "__main__":
    raise SystemExit(main())
