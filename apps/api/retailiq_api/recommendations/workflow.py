import csv
import io
from datetime import date

from ..data.ingestion import import_file
from ..data.ingestion_csv import HEADER, DatasetSpec, parse_csv
from ..data.read_service import ReadService, require_dataset
from ..ml.repository import coverage_available
from .model import Plan, fit
from .repository import rows

DEMO_SLUG = "retail-recommendation-demo"
DEMO_PLAN = Plan(
    start=date(2025, 10, 1),
    cutoff=date(2025, 11, 1),
    observed_through=date(2025, 12, 1),
    data_kind="synthetic",
)
PRODUCTS = (
    "Pour-over brewer",
    "Coffee filters",
    "Coffee beans",
    "Travel mug",
    "Ceramic cup",
    "Tea infuser",
    "Green tea",
    "Tea kettle",
    "Glass teapot",
    "Tea strainer",
    "Notebook",
    "Pen set",
    "Desk organizer",
    "Pencil case",
    "Planner",
)


def demo_csv():
    stream = io.StringIO(newline="")
    writer = csv.writer(stream, lineterminator="\n")
    writer.writerow(HEADER)

    def sale(order, customer, day, items):
        for i in items:
            writer.writerow(
                (
                    f"{order}-{i}",
                    order,
                    customer,
                    f"item-{i}",
                    PRODUCTS[i],
                    ("Coffee", "Tea", "Stationery")[i // 5],
                    f"{day}T12:00:00Z",
                    "sale",
                    "Demo",
                    1,
                    10 + i,
                )
            )

    for group in range(3):
        base = group * 5
        for i in range(40):
            offset = i % 5
            customer = f"synthetic-{group}-{i}"
            sale(
                f"train-{group}-{i}",
                customer,
                "2025-10-15",
                [base + offset, base + (offset + 1) % 5],
            )
            sale(f"test-{group}-{i}", customer, "2025-11-15", [base + (offset + 2) % 5])
        for i in range(5):
            sale(
                f"anon-{group}-{i}",
                "",
                "2025-10-20",
                [base + i, base + (i + 1) % 5, base + (i + 2) % 5],
            )
        sale(f"cold-{group}", f"new-{group}", "2025-11-30", [base])
    return stream.getvalue().encode()


def seed_demo(database):
    return import_file(
        database,
        DatasetSpec(DEMO_SLUG, "Synthetic recommendation demo (not real customers)", "GBP", "UTC"),
        parse_csv(demo_csv()),
        "synthetic-recommendations.csv",
    )


def train_dataset(database, slug, plan):
    if slug == DEMO_SLUG and plan.data_kind != "synthetic":
        raise ValueError("Demo must be synthetic")
    with ReadService(database).snapshot() as session:
        dataset = require_dataset(session, slug)
        if not coverage_available(session, dataset.id, plan.observed_through):
            raise ValueError("Insufficient observed event coverage")
        return fit(
            slug,
            dataset.id,
            plan,
            rows(session, dataset.id, plan.start, plan.cutoff),
            rows(session, dataset.id, plan.cutoff, plan.observed_through),
        )
