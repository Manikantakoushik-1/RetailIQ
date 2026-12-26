"""Deterministic rules, exact ratio arithmetic and model-refusal boundaries."""

from datetime import date
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from retailiq_api.data.analytics_service import metrics
from retailiq_api.insights import routes
from retailiq_api.insights.routes import (
    ChurnContext,
    ChurnEvidence,
    InsightsQuery,
    LeadingProduct,
    compare,
    ratio,
    signal_codes,
)

START = date(2025, 10, 1)
END = date(2025, 12, 1)
PRIOR = date(2025, 8, 1)
BASE = "/api/v1/datasets/retail-demo/business-insights"


def m(gross=0, returns=0, orders=0):
    return metrics(
        {
            "gross_sales": gross,
            "return_amount": returns,
            "net_revenue": gross - returns,
            "sale_orders": orders,
            "transactions": orders,
        }
    )


@pytest.mark.parametrize(
    "numerator,denominator,expected",
    [(1, 3, "0.3333"), (-1, 32, "-0.0313"), (1, 32, "0.0313"), (0, 1, "0.0000")],
)
def test_ratio(numerator, denominator, expected):
    assert ratio(numerator, denominator) == Decimal(expected)


def test_undefined_ratios():
    assert ratio(1, 0) is None
    assert ratio(1, -1) is None


@pytest.mark.parametrize(
    "current,previous,first,latest,status,change",
    [
        (m(90, 0, 2), m(100, 0, 2), PRIOR, date(2025, 11, 30), "comparable", "-0.1000"),
        (m(100, 110, 2), m(100, 0, 2), PRIOR, date(2025, 11, 30), "comparable", "-1.1000"),
        (m(90, 0, 2), m(100, 0, 2), START, date(2025, 11, 30), "outside_observed_range", None),
        (m(90, 0, 2), m(100, 0, 2), PRIOR, date(2025, 11, 29), "outside_observed_range", None),
        (m(90, 0, 2), m(), PRIOR, date(2025, 11, 30), "missing_activity", None),
        (m(90, 0, 2), m(100, 101, 2), PRIOR, date(2025, 11, 30), "nonpositive_baseline", None),
    ],
)
def test_compare(current, previous, first, latest, status, change):
    assert compare(current, previous, first, latest, PRIOR, END) == (
        status,
        Decimal(change) if change else None,
    )


def test_no_suggestions_on_empty_data():
    assert signal_codes(m(), None, None, 0, None, None, ChurnContext(state="not_active")) == []


def test_signal_priority():
    product = LeadingProduct(
        product_id="P", name=None, gross_sales=50, net_revenue=50, gross_share=Decimal("0.50")
    )
    context = ChurnContext(
        state="ready",
        cohort_size=20,
        evidence=ChurnEvidence(
            model_id="a" * 64,
            data_kind="synthetic",
            lookback_start=START,
            as_of=END,
            observed_through=START,
            horizon=30,
            threshold=0.5,
            flagged=5,
            flagged_share=Decimal("0.25"),
        ),
    )
    assert signal_codes(
        m(100, 10, 20), Decimal("-0.10"), Decimal("0.10"), 20, Decimal("0.20"), product, context
    ) == [
        "review_returns",
        "revenue_decline",
        "review_model_risk",
        "review_repeat_purchase",
        "review_product_concentration",
    ]
    assert signal_codes(
        m(100, 0, 19),
        Decimal("0.10"),
        Decimal("0"),
        19,
        Decimal("0.2"),
        product,
        ChurnContext(state="not_active"),
    ) == ["revenue_growth"]
    assert signal_codes(m(0, 10), None, None, 0, None, None, ChurnContext(state="not_active")) == [
        "review_returns"
    ]


@pytest.mark.parametrize(
    "state", ["country_filtered", "not_active", "unavailable", "cutoff_not_supported"]
)
def test_model_unavailable_never_scores(monkeypatch, state):
    dataset = SimpleNamespace(id=1)
    query = InsightsQuery(
        start=START, end=END, country="GB" if state == "country_filtered" else None
    )

    def active(_):
        if state == "country_filtered":
            pytest.fail("Country-filtered request must not load a dataset-wide model")
        if state == "unavailable":
            raise HTTPException(503)
        if state == "not_active":
            return None
        return "m", SimpleNamespace(
            plan=SimpleNamespace(observed_through=date(2025, 12, 2), lookback=60)
        )

    monkeypatch.setattr(routes.churn, "active", active)
    assert routes.model_context(None, dataset, query, date(2025, 11, 30)).state == state


@pytest.mark.parametrize(
    "size,state",
    [(0, "insufficient_cohort"), (19, "insufficient_cohort"), (20001, "cohort_limit_exceeded")],
)
def test_model_budget(monkeypatch, size, state):
    model = SimpleNamespace(plan=SimpleNamespace(observed_through=START, lookback=60))
    monkeypatch.setattr(routes.churn, "active", lambda _: ("m", model))

    class Rows:
        def mappings(self):
            return self

        def all(self):
            return [None] * size

    session = SimpleNamespace(execute=lambda _: Rows())
    result = routes.model_context(
        session, SimpleNamespace(id=1), InsightsQuery(start=START, end=END), date(2025, 11, 30)
    )
    assert result.state == state and result.cohort_size == size and result.evidence is None


def test_previous_window_boundary():
    with pytest.raises(ValueError):
        InsightsQuery(start="1900-01-01", end="1900-01-03")


def test_db_failure(client):
    response = client.get(BASE, params={"start": START, "end": END})
    assert response.status_code == 503 and response.headers["X-Request-ID"]
