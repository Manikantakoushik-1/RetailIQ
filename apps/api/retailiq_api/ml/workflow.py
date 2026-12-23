"""Offline training and isolated deterministic synthetic example."""

import csv
import io
import random
from datetime import date, timedelta

from ..data.ingestion import import_file
from ..data.ingestion_csv import HEADER, DatasetSpec, parse_csv
from ..data.read_service import ReadService, require_dataset
from .model import TrainingPlan, train
from .repository import coverage_available, examples

DEMO_SLUG = "retail-churn-demo"
DEMO_AS_OF = date(2025, 12, 1)
DEMO_PLAN = TrainingPlan(
    train=date(2025, 3, 1),
    validation=date(2025, 6, 1),
    test=date(2025, 9, 1),
    observed_through=date(2025, 10, 1),
    data_kind="synthetic",
)


def train_dataset(database, slug, plan):
    if slug == DEMO_SLUG and plan.data_kind != "synthetic":
        raise ValueError("Demo must be marked synthetic")
    with ReadService(database).snapshot() as session:
        dataset = require_dataset(session, slug)
        if not coverage_available(session, dataset.id, plan.observed_through):
            raise ValueError("Insufficient observed event coverage")
        splits = [
            examples(session, dataset.id, cutoff, plan.lookback, plan.horizon)
            for cutoff in (plan.train, plan.validation, plan.test)
        ]
        identity = (dataset.slug, dataset.id, dataset.currency)
    return train(*identity, plan, *splits)


def demo_csv():
    stream = io.StringIO(newline="")
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(HEADER)
    rng = random.Random(4127)
    index = 0
    for cutoff in (DEMO_PLAN.train, DEMO_PLAN.validation, DEMO_PLAN.test, DEMO_AS_OF):
        for i in range(100):
            freq = rng.randint(1, 6)
            recency = rng.randint(1, 45)
            customer = f"synthetic-{i:03d}"
            price = rng.randint(10, 90)

            def sale(day):
                nonlocal index
                index += 1
                key = f"churn-{index}"
                writer.writerow(
                    (
                        key,
                        key,
                        customer,
                        "demo-item",
                        "Synthetic item",
                        "Demo",
                        f"{day}T12:00:00Z",
                        "sale",
                        "Demo",
                        1,
                        price,
                    )
                )

            for j in range(freq):
                sale(cutoff - timedelta(days=recency + j))
            if cutoff != DEMO_AS_OF and rng.random() < max(
                0.1, min(0.9, 0.65 + 0.07 * freq - 0.012 * recency)
            ):
                sale(cutoff + timedelta(days=rng.randint(0, 29)))
    # Explicit coverage sanity check for the inference cutoff.
    writer.writerow(
        (
            "boundary",
            "boundary",
            "",
            "demo-item",
            "Synthetic item",
            "Demo",
            "2025-11-30T12:00:00Z",
            "sale",
            "Demo",
            1,
            1,
        )
    )
    return stream.getvalue().encode()


def seed_demo(database):
    return import_file(
        database,
        DatasetSpec(DEMO_SLUG, "Synthetic churn demo (not real customers)", "GBP", "UTC"),
        parse_csv(demo_csv()),
        "synthetic-churn.csv",
    )
