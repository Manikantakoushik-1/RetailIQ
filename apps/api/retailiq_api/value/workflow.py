"""Use the existing isolated synthetic dataset or a trusted observed dataset."""

from ..data.read_service import ReadService, require_dataset
from ..ml.repository import coverage_available
from ..ml.workflow import DEMO_SLUG
from .model import train
from .repository import examples


def train_dataset(database, slug, plan):
    if slug == DEMO_SLUG and plan.data_kind != "synthetic":
        raise ValueError("Demo must be marked synthetic")
    with ReadService(database).snapshot() as session:
        dataset = require_dataset(session, slug)
        if not coverage_available(session, dataset.id, plan.observed_through):
            raise ValueError("Insufficient observed coverage")
        splits = [
            examples(session, dataset.id, c, plan) for c in (plan.train, plan.validation, plan.test)
        ]
        identity = (dataset.slug, dataset.id, dataset.currency)
    return train(*identity, plan, *splits)
