"""Read-only model operations and bounded historical feature diagnostics."""

from datetime import date
from statistics import fmean
from typing import Annotated, Generic, Literal, TypeVar

from fastapi import APIRouter, HTTPException, Query
from pydantic import Field, FiniteFloat, model_validator

from ..data.customer_repository import cohort_feature_statement
from ..data.customer_service import feature
from ..data.read_routes import Service, Slug, execute
from ..data.read_service import require_dataset
from ..ml import routes as churn
from ..ml.model import FEATURES, MAX_CUSTOMERS, Strict, vector
from ..ml.repository import last_event
from ..recommendations import routes as recommendations
from ..value import routes as value

router = APIRouter(prefix="/datasets/{slug}/model-monitoring", tags=["model operations"])
T = TypeVar("T")
MIN_COHORT = 20
State = Literal["active", "not_active", "unavailable"]


class Entry(Strict, Generic[T]):
    state: State
    model: T | None = None

    @model_validator(mode="after")
    def consistent(self):
        if (self.state == "active") != (self.model is not None):
            raise ValueError("Inconsistent model state")
        return self


class ModelInventory(Strict):
    dataset_id: str
    dataset_slug: str
    currency: str
    latest_event_day: date | None
    churn: Entry[churn.ModelInfo]
    value: Entry[value.ModelInfo]
    recommendations: Entry[recommendations.ModelInfo]


def inspect_model(dataset, module, info, fields):
    """Only registry/identity failures become per-model unavailable states."""
    try:
        result = module.active(dataset)
    except HTTPException as error:
        if error.status_code != 503:
            raise
        return Entry[info](state="unavailable")
    if result is None:
        return Entry[info](state="not_active")
    model_id, artifact = result
    return Entry[info](state="active", model=info(model_id=model_id, **fields(artifact)))


def inventory(reader, slug):
    # One DB snapshot, one latest-event lookup, independently verified artifact reads.
    # Registry activation is atomic per model, not across all three registries.
    with reader.snapshot() as session:
        dataset = require_dataset(session, slug)
        return ModelInventory(
            dataset_id=str(dataset.id),
            dataset_slug=dataset.slug,
            currency=dataset.currency,
            latest_event_day=last_event(session, dataset.id),
            churn=inspect_model(
                dataset,
                churn,
                churn.ModelInfo,
                lambda m: dict(
                    plan=m.plan,
                    train_n=m.train_n,
                    prevalence=m.prevalence,
                    threshold=m.threshold,
                    validation=m.validation,
                    test=m.test,
                ),
            ),
            value=inspect_model(
                dataset,
                value,
                value.ModelInfo,
                lambda m: dict(
                    plan=m.plan,
                    train_n=m.train_n,
                    currency=m.currency,
                    regularization=m.regularization,
                    validation=m.validation,
                    test=m.test,
                ),
            ),
            recommendations=inspect_model(
                dataset,
                recommendations,
                recommendations.ModelInfo,
                lambda m: dict(
                    plan=m.plan,
                    baskets=m.baskets,
                    products=len(m.items),
                    pairs=len(m.pairs),
                    test=m.test,
                ),
            ),
        )


class ShiftQuery(churn.PredictionRequest):
    kind: Literal["churn", "value"]


class FeatureShift(Strict):
    feature: Literal["recency_days", "log_frequency", "signed_log_monetary"]
    training_mean: FiniteFloat
    training_scale: FiniteFloat = Field(gt=0)
    cohort_mean: FiniteFloat
    standardized_shift: FiniteFloat


class ShiftReport(Strict):
    dataset_slug: str
    dataset_id: str
    kind: Literal["churn", "value"]
    model_id: str
    as_of: date
    start: date
    status: Literal["ready", "insufficient_cohort", "cohort_limit_exceeded"]
    cohort_size: int = Field(ge=0, le=MAX_CUSTOMERS + 1)
    features: list[FeatureShift] = Field(max_length=3)


def summarize_shift(vectors, parameters):
    n = len(vectors)
    if n > MAX_CUSTOMERS:
        return "cohort_limit_exceeded", []
    if n < MIN_COHORT:
        return "insufficient_cohort", []
    columns = zip(*vectors, strict=True)
    features = []
    for name, col, mean, scale in zip(
        FEATURES, columns, parameters.means, parameters.scales, strict=True
    ):
        current = fmean(col)
        features.append(
            FeatureShift(
                feature=name,
                training_mean=mean,
                training_scale=scale,
                cohort_mean=current,
                standardized_shift=(current - mean) / scale,
            )
        )
    return "ready", features


def feature_shift(reader, slug, query):
    module = churn if query.kind == "churn" else value
    with reader.snapshot() as session:
        dataset = require_dataset(session, slug)
        # Reuse serving's version pin and temporal coverage checks.
        mid, model, scope = module.prediction_context(session, dataset, query)
        rows = (
            session.execute(
                cohort_feature_statement(dataset.id, scope)
                .order_by("customer_id")
                .limit(MAX_CUSTOMERS + 1)
            )
            .mappings()
            .all()
        )
        n = len(rows)
        if n > MAX_CUSTOMERS:
            status, result = "cohort_limit_exceeded", []
        else:
            status, result = summarize_shift(
                [vector(feature(row, scope).rfm) for row in rows], model.parameters
            )
        return ShiftReport(
            dataset_slug=slug,
            dataset_id=str(dataset.id),
            kind=query.kind,
            model_id=mid,
            as_of=query.as_of,
            start=scope.start,
            status=status,
            cohort_size=n,
            features=result,
        )


@router.get("", response_model=ModelInventory)
def model_inventory(slug: Slug, reader: Service):
    return execute(lambda: inventory(reader, slug))


@router.get("/feature-shift", response_model=ShiftReport)
def model_feature_shift(slug: Slug, query: Annotated[ShiftQuery, Query()], reader: Service):
    return execute(lambda: feature_shift(reader, slug, query))
