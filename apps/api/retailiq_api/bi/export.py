"""Build one immutable BI snapshot using existing domain services in a read-only transaction."""

from datetime import UTC, datetime
from pathlib import Path

from fastapi import HTTPException
from sqlalchemy import Date, and_, cast, func, select

from ..data import analytics_repository as analytics
from ..data import customer_repository as customers
from ..data import segment_repository as segments
from ..data.analytics_contracts import AnalyticsQuery
from ..data.analytics_service import metrics
from ..data.customer_contracts import CustomerFeatureQuery
from ..data.models import Customer, Order, OrderItem, Product
from ..data.read_service import ReadService, require_dataset
from ..data.segment_service import scored_customer
from ..ml import routes as churn
from ..recommendations import routes as recommendation
from ..recommendations.model import Ranker, aggregate
from ..recommendations.repository import rows as recommendation_rows
from ..value import routes as value
from .contract import (
    MAX_DIM,
    MAX_LINES,
    MAX_REC,
    MAX_SCORED,
    SCHEMA,
    days,
    label,
    money,
    publish,
    require,
)


def bounded(session, statement, limit):
    result = session.execute(statement.limit(limit + 1)).mappings().all()
    require(len(result) <= limit, "BI row budget exceeded; shorten the window or use a warehouse")
    return result


def unavailable(kind):
    return (kind, "unavailable", "", "", "", "", 0)


def predictive(session, dataset, cutoff, module, kind, tables, table):
    result = module.active(dataset)
    if result is None:
        return unavailable(kind)
    mid, _ = result
    # Reuse eligibility, version and coverage validation. Load once more via the
    # established helper; a concurrent activation fails closed rather than mixing versions.
    _, model, scope = module.prediction_context(
        session, dataset, module.PredictionRequest(as_of=cutoff, model_id=mid)
    )
    cohort = bounded(
        session,
        customers.cohort_feature_statement(dataset.id, scope).order_by("customer_id"),
        MAX_SCORED,
    )
    for row in cohort:
        prediction = module.score_customer(row, scope, model)
        if kind == "churn":
            values = (prediction.probability, int(prediction.flagged))
        else:
            values = (prediction.expected_gross, prediction.historical_rate)
        tables[table].append((prediction.customer_id, *values))
    return (
        kind,
        "active",
        mid,
        cutoff.isoformat(),
        model.plan.horizon,
        model.plan.lookback,
        len(cohort),
    )


def recommendations(session, dataset, cutoff, customer_ids, tables):
    result = recommendation.active(dataset)
    if result is None:
        return unavailable("recommendations")
    mid, model = result
    require(model.plan.observed_through <= cutoff, "Recommendation snapshot exceeds report cutoff")
    require(len(customer_ids) <= MAX_REC, "Recommendation cohort exceeds BI ranking budget")
    ranker = Ranker.from_model(model)
    # One bounded historical read, one ranker; equivalent to the per-customer endpoint.
    _, histories = aggregate(
        recommendation_rows(session, dataset.id, model.plan.start, model.plan.observed_through)
    )
    for cid in customer_ids:
        history = histories.get(int(cid), set())
        mode = "personalized" if history.intersection(ranker.counts) else "cold_start"
        for rank, (pid, score, _) in enumerate(ranker.rank(history, 5), 1):
            tables["FactRecommendation"].append((cid, str(pid), rank, score, mode))
    return (
        "recommendations",
        "active",
        mid,
        model.plan.observed_through.isoformat(),
        "",
        (model.plan.observed_through - model.plan.start).days,
        len(customer_ids),
    )


def collect(reader: ReadService, slug: str, query: AnalyticsQuery):
    require(query.country is None, "BI exports are dataset-wide, not country-filtered")
    tables = {name: [] for name in SCHEMA}
    with reader.snapshot() as session:
        dataset = require_dataset(session, slug)
        did = dataset.id
        schema_scope = CustomerFeatureQuery(start=query.start, end=query.end)
        tables["DimDate"] = days(query.start, query.end)
        tables["DimCustomer"] = [("0",)] + [
            (str(row["id"]),)
            for row in bounded(
                session,
                select(Customer.id).where(Customer.dataset_id == did).order_by(Customer.id),
                MAX_DIM,
            )
        ]
        tables["DimProduct"] = [
            (str(row["id"]), label(row["name"] or f"Product #{row['id']}"), label(row["category"]))
            for row in bounded(
                session,
                select(Product.id, Product.name, Product.category)
                .where(Product.dataset_id == did)
                .order_by(Product.id),
                MAX_DIM,
            )
        ]
        statement = (
            select(
                OrderItem.id.label("line_id"),
                Order.id.label("order_id"),
                Order.customer_id,
                OrderItem.product_id,
                cast(func.timezone("UTC", Order.ordered_at), Date).label("day"),
                Order.country,
                Order.kind,
                OrderItem.quantity,
                (OrderItem.quantity * OrderItem.unit_price).label("amount"),
            )
            .select_from(Order)
            .join(
                OrderItem,
                and_(OrderItem.dataset_id == Order.dataset_id, OrderItem.order_id == Order.id),
            )
            .where(*analytics.order_scope(did, query), OrderItem.dataset_id == did)
            .order_by(OrderItem.id)
        )
        tables["FactSales"] = [
            (
                str(row["line_id"]),
                str(row["order_id"]),
                str(row["customer_id"] or 0),
                str(row["product_id"]),
                row["day"].isoformat(),
                label(row["country"]),
                row["kind"],
                row["quantity"],
                money(row["amount"]),
            )
            for row in bounded(session, statement, MAX_LINES)
        ]
        summary = metrics(analytics.summary(session, did, query)).model_dump()
        tables["Snapshot"] = [
            (
                slug,
                dataset.currency,
                query.start.isoformat(),
                query.end.isoformat(),
                "UTC",
                datetime.now(UTC).isoformat(),
                *(summary[key] for key in SCHEMA["Snapshot"][6:]),
            )
        ]
        cohort = segments.scored_cohort(did, schema_scope)
        for row in bounded(session, select(cohort).order_by(cohort.c.customer_id), MAX_SCORED):
            customer = scored_customer(row, schema_scope)
            rfm, score = customer.rfm, customer.scores
            tables["FactRFM"].append(
                (
                    customer.customer_id,
                    rfm.recency_days,
                    rfm.frequency,
                    money(rfm.monetary),
                    score.recency,
                    score.frequency,
                    score.monetary,
                    customer.segment.value,
                )
            )
        try:
            tables["ModelStatus"] = [
                predictive(session, dataset, query.end, churn, "churn", tables, "FactChurn"),
                predictive(session, dataset, query.end, value, "value", tables, "FactValue"),
                recommendations(
                    session, dataset, query.end, [row[0] for row in tables["FactRFM"]], tables
                ),
            ]
        except HTTPException as exc:
            raise ValueError(
                f"Active model is unavailable or incompatible (HTTP {exc.status_code})"
            ) from None
    return tables


def export(reader: ReadService, slug: str, query: AnalyticsQuery, output: Path):
    require(not output.exists(), "Choose a new snapshot directory")
    return publish(output, collect(reader, slug, query))
