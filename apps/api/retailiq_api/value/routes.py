"""Development-only version-pinned predictions. No model fitting in requests."""

from datetime import date, timedelta
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from pydantic import Field, field_validator

from ..data.analytics_contracts import MAX_DATE, MIN_DATE, AnalyticsQuery
from ..data.customer_contracts import CustomerFeaturePageQuery, RFMFeatures
from ..data.customer_repository import eligible_customers, features
from ..data.customer_service import feature
from ..data.read_cursor import Position, decode_cursor, encode_cursor, scope_digest
from ..data.read_routes import Service, Slug, execute
from ..data.read_service import require_dataset
from ..ml.model import Strict, TrainingPlan, vector
from ..ml.repository import coverage_available, window
from .model import Evaluation, amount, estimate
from .registry import ArtifactError, load

router = APIRouter(prefix="/datasets/{slug}/value", tags=["customer value"])


class ModelInfo(Strict):
    model_id: str
    plan: TrainingPlan
    train_n: int
    currency: str
    regularization: float
    validation: Evaluation
    test: Evaluation


class ModelStatus(Strict):
    model: ModelInfo | None


class PredictionRequest(Strict):
    as_of: date
    model_id: str = Field(pattern=r"^[a-f0-9]{64}$")

    @field_validator("as_of", mode="before")
    @classmethod
    def exact_date(cls, value):
        result = AnalyticsQuery.exact_date(value)
        if not MIN_DATE <= result <= MAX_DATE:
            raise ValueError("Invalid cutoff")
        return result


class PredictionQuery(PredictionRequest):
    limit: int = Field(default=25, ge=1, le=100)
    cursor: str | None = Field(default=None, min_length=1, max_length=512)


class Prediction(Strict):
    customer_id: str
    rfm: RFMFeatures
    expected_gross: float
    historical_rate: float


class PredictionPage(Strict):
    model_id: str
    dataset_slug: str
    as_of: date
    horizon: int
    currency: str
    items: list[Prediction]
    next_cursor: str | None


class PredictionDetail(Strict):
    model_id: str
    dataset_slug: str
    as_of: date
    horizon: int
    currency: str
    prediction: Prediction


def active(dataset):
    try:
        result = load(dataset.slug)
        if result and (
            result[1].dataset_id != str(dataset.id) or result[1].currency != dataset.currency
        ):
            raise ArtifactError("Dataset mismatch")
        return result
    except ArtifactError:
        raise HTTPException(status_code=503) from None


def metadata(reader, slug):
    with reader.snapshot() as session:
        result = active(require_dataset(session, slug))
        if result is None:
            return ModelStatus(model=None)
        mid, model = result
        return ModelStatus(
            model=ModelInfo(
                model_id=mid,
                plan=model.plan,
                train_n=model.train_n,
                currency=model.currency,
                regularization=model.regularization,
                validation=model.validation,
                test=model.test,
            )
        )


def prediction_context(session, dataset, query):
    result = active(dataset)
    if not result or result[0] != query.model_id:
        raise HTTPException(status_code=409)
    mid, model = result
    if query.as_of < model.plan.observed_through or query.as_of < MIN_DATE + timedelta(
        days=model.plan.lookback
    ):
        raise HTTPException(status_code=422)
    if not coverage_available(session, dataset.id, query.as_of):
        raise HTTPException(status_code=422)
    return mid, model, window(query.as_of, model.plan.lookback)


def score_customer(row, q, model):
    customer = feature(row, q)
    values = vector(customer.rfm)
    try:
        rate = amount(customer.metrics.gross_sales) * model.plan.horizon / model.plan.lookback
    except ValueError:
        raise HTTPException(status_code=422) from None
    p = estimate(model.parameters, model.target_mean, model.target_scale, values)
    return Prediction(
        customer_id=customer.customer_id, rfm=customer.rfm, expected_gross=p, historical_rate=rate
    )


def predict_customer(reader, slug, customer_id, query):
    with reader.snapshot() as session:
        dataset = require_dataset(session, slug)
        mid, model, q = prediction_context(session, dataset, query)
        rows = features(session, dataset.id, q, [customer_id])
        if not rows:
            raise HTTPException(status_code=404)
        return PredictionDetail(
            model_id=mid,
            dataset_slug=slug,
            as_of=query.as_of,
            horizon=model.plan.horizon,
            currency=model.currency,
            prediction=score_customer(rows[0], q, model),
        )


def predict(reader, slug, query):
    with reader.snapshot() as session:
        dataset = require_dataset(session, slug)
        mid, model, scope = prediction_context(session, dataset, query)
        q = CustomerFeaturePageQuery(**scope.model_dump(), limit=query.limit)
        digest = scope_digest("value-v1", slug, {"model_id": mid, "as_of": query.as_of.isoformat()})
        after = decode_cursor(query.cursor, digest)
        ids = eligible_customers(session, dataset.id, q, after)
        visible = ids[: q.limit]
        items = [score_customer(row, q, model) for row in features(session, dataset.id, q, visible)]
        return PredictionPage(
            model_id=mid,
            dataset_slug=slug,
            as_of=query.as_of,
            horizon=model.plan.horizon,
            currency=model.currency,
            items=items,
            next_cursor=encode_cursor(digest, Position(visible[-1]))
            if len(ids) > q.limit
            else None,
        )


@router.get("/model", response_model=ModelStatus)
def model_metadata(slug: Slug, reader: Service):
    return execute(lambda: metadata(reader, slug))


@router.get("/predictions", response_model=PredictionPage)
def predictions(slug: Slug, query: Annotated[PredictionQuery, Query()], reader: Service):
    return execute(lambda: predict(reader, slug, query))
