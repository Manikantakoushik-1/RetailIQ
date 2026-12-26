"""Model monitoring contracts, bounded diagnostics and independent artifact failure."""

from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from retailiq_api.ml.model import Parameters
from retailiq_api.monitoring.routes import (
    MAX_CUSTOMERS,
    Entry,
    ShiftQuery,
    inspect_model,
    summarize_shift,
)

PARAMS = Parameters(means=(10, 2, 5), scales=(2, 1, 4), weights=(0, 0, 0), intercept=0)


@pytest.mark.parametrize("size", [0, 19, 20, 100])
def test_mean_shift(size):
    state, rows = summarize_shift([(12, 1, 5)] * size, PARAMS)
    if size < 20:
        assert state == "insufficient_cohort" and rows == []
    else:
        assert state == "ready"
        assert [v.standardized_shift for v in rows] == [1, -1, 0]
        assert [v.cohort_mean for v in rows] == [12, 1, 5]


def test_budget():
    assert summarize_shift([(0, 0, 0)] * (MAX_CUSTOMERS + 1), PARAMS) == (
        "cohort_limit_exceeded",
        [],
    )


@pytest.mark.parametrize(
    "state,model", [("active", None), ("not_active", "payload"), ("unavailable", "payload")]
)
def test_entry_consistency(state, model):
    with pytest.raises(ValueError):
        Entry[str](state=state, model=model)


def test_unrelated_error_not_swallowed():
    def error(_):
        raise HTTPException(status_code=403)

    with pytest.raises(HTTPException, match="403"):
        inspect_model(None, SimpleNamespace(active=error), str, lambda m: {})


def test_shift_query_requires_kind_and_version():
    with pytest.raises(ValueError):
        ShiftQuery(kind="recommendations", model_id="a" * 64, as_of=date(2025, 12, 1))
    with pytest.raises(ValueError):
        ShiftQuery(kind="churn", model_id="bad", as_of=date(2025, 12, 1))


def test_unavailable_without_db(client):
    result = client.get("/api/v1/datasets/retail-demo/model-monitoring")
    assert result.status_code == 503
    assert result.headers["X-Request-ID"]
