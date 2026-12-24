"""Loopback-only product discovery with version-pinned, bounded results."""

from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import Field, model_validator
from sqlalchemy import select

from ..data.models import Customer, Product
from ..data.read_routes import Service, Slug, execute
from ..data.read_service import require_dataset
from ..ml.model import Strict
from .model import Evaluation, Plan, Ranker, aggregate
from .registry import ArtifactError, load
from .repository import rows

router = APIRouter(prefix="/datasets/{slug}/recommendations", tags=["recommendations"])


class ModelInfo(Strict):
    model_id: str
    plan: Plan
    baskets: int
    products: int
    pairs: int
    test: Evaluation


class Status(Strict):
    model: ModelInfo | None


class Search(Strict):
    model_id: str = Field(pattern=r"^[a-f0-9]{64}$")
    product_id: int | None = Field(default=None, gt=0, le=2**63 - 1)
    customer_id: int | None = Field(default=None, gt=0, le=2**63 - 1)
    limit: int = Field(default=5, ge=1, le=20)

    @model_validator(mode="after")
    def context(self):
        if self.product_id is not None and self.customer_id is not None:
            raise ValueError("Choose one context")
        return self


class Affinity(Strict):
    source_id: str
    cooccurrences: int
    support: float
    confidence: float
    lift: float


class Result(Strict):
    product_id: str
    name: str
    category: str | None
    support: float
    score: float
    affinity: Affinity | None


class Page(Strict):
    model_id: str
    dataset_slug: str
    as_of: str
    mode: Literal["popular", "product", "personalized", "cold_start"]
    items: list[Result]


def active(dataset):
    try:
        result = load(dataset.slug)
        if result and result[1].dataset_id != str(dataset.id):
            raise ArtifactError("Dataset mismatch")
        return result
    except ArtifactError:
        raise HTTPException(status_code=503) from None


def model_status(reader, slug):
    with reader.snapshot() as session:
        result = active(require_dataset(session, slug))
        if result is None:
            return Status(model=None)
        mid, m = result
        return Status(
            model=ModelInfo(
                model_id=mid,
                plan=m.plan,
                baskets=m.baskets,
                products=len(m.items),
                pairs=len(m.pairs),
                test=m.test,
            )
        )


def recommendations(reader, slug, q):
    with reader.snapshot() as session:
        dataset = require_dataset(session, slug)
        result = active(dataset)
        if not result or result[0] != q.model_id:
            raise HTTPException(status_code=409)
        mid, m = result
        ranker = Ranker.from_model(m)
        history = set()
        mode = "popular"
        if q.product_id is not None:
            # A product introduced after training has no learned affinity.
            if q.product_id not in ranker.counts:
                raise HTTPException(status_code=404)
            history = {q.product_id}
            mode = "product"
        elif q.customer_id is not None:
            if (
                session.scalar(
                    select(Customer.id).where(
                        Customer.dataset_id == dataset.id, Customer.id == q.customer_id
                    )
                )
                is None
            ):
                raise HTTPException(status_code=404)
            try:
                _, histories = aggregate(
                    rows(session, dataset.id, m.plan.start, m.plan.observed_through, q.customer_id)
                )
            except ValueError:
                raise HTTPException(status_code=422) from None
            history = histories.get(q.customer_id, set())
            mode = "personalized" if history.intersection(ranker.counts) else "cold_start"
        ranked = ranker.rank(history, q.limit)
        ids = [i for i, _, _ in ranked]
        products = {
            p.id: p
            for p in session.scalars(
                select(Product).where(Product.dataset_id == dataset.id, Product.id.in_(ids))
            )
        }
        if len(products) != len(ids):
            raise HTTPException(status_code=503)
        return Page(
            model_id=mid,
            dataset_slug=slug,
            as_of=m.plan.observed_through.isoformat(),
            mode=mode,
            items=[
                Result(
                    product_id=str(i),
                    name=products[i].name or f"Product #{i}",
                    category=products[i].category,
                    support=ranker.counts[i] / m.baskets,
                    score=score,
                    affinity=Affinity(source_id=str(source), **ranker.affinity(source, i))
                    if source is not None
                    else None,
                )
                for i, score, source in ranked
            ],
        )


@router.get("/model", response_model=Status)
def metadata(slug: Slug, reader: Service):
    return execute(lambda: model_status(reader, slug))


@router.get("/rank", response_model=Page)
def rank(slug: Slug, q: Annotated[Search, Query()], reader: Service):
    return execute(lambda: recommendations(reader, slug, q))
