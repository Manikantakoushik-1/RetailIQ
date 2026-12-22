"""Test real database window functions against an independent integer oracle."""
# Imported pytest fixtures intentionally share names with injected test arguments.
# ruff: noqa: F811

from decimal import Decimal, localcontext
from itertools import product

import pytest
from sqlalchemy import Integer, column, event, select, values
from test_customer_postgres import (  # noqa: F401
    DEMO,
    MIX,
    OTHER,
    PRECISION,
    SCALE,
    WINDOW,
    id_for,
)
from test_customer_postgres import (
    http as http,
)
from test_customer_postgres import (
    rfm_engine as rfm_engine,
)
from test_ingestion_csv import changed, csv_bytes

from retailiq_api.data.database import Database
from retailiq_api.data.ingestion import import_file
from retailiq_api.data.ingestion_csv import DatasetSpec, parse_csv
from retailiq_api.data.segment_contracts import Segment
from retailiq_api.data.segment_repository import segment_expression

pytestmark = pytest.mark.postgres
VARIED = "rfm-varied"
WIDE = {"start": "2025-01-01", "end": "2025-01-11"}


@pytest.fixture(scope="module")
def varied(rfm_engine):
    rows = []
    # Five distinct recency values, varied frequencies, net values and ties.
    for i in range(20):
        day = 1 + (i % 5) * 2
        count = 1 + ((i * 3) % 7)
        price = (i * 11) % 13
        for j in range(count):
            rows.append(
                changed(
                    line_id=f"line-{i}-{j}",
                    order_id=f"order-{i}-{j}",
                    customer_id=f"customer-{i}",
                    ordered_at=f"2025-01-{day:02d}T12:00:00Z",
                    kind="sale",
                    quantity="1",
                    unit_price=str(price),
                    country="France" if i % 3 == 0 else "UK",
                )
            )
        if i % 4 == 0:
            rows.append(
                changed(
                    line_id=f"return-{i}",
                    order_id=f"return-{i}",
                    customer_id=f"customer-{i}",
                    ordered_at="2025-01-10T12:00:00Z",
                    kind="return",
                    quantity="1",
                    unit_price="24",
                    country="France" if i % 3 == 0 else "UK",
                )
            )
    # Seed a large future sale to verify it cannot change historical ranks.
    rows.append(
        changed(
            line_id="future",
            order_id="future",
            customer_id="customer-0",
            ordered_at="2025-01-11T00:00:00Z",
            quantity="1",
            unit_price="9999",
            country="France",
        )
    )
    import_file(
        Database(rfm_engine),
        DatasetSpec(VARIED, VARIED, "GBP", "UTC"),
        parse_csv(csv_bytes(*rows)),
        "sample.csv",
    )
    return VARIED


def url(slug=DEMO, suffix=""):
    return f"/api/v1/datasets/{slug}/customer-segments{suffix}"


def get(http, slug=DEMO, suffix="", window=WINDOW, **params):
    response = http.get(url(slug, suffix), params=window | params)
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Request-ID"]
    return response.json()


def oracle_score(value, cohort):
    return 1 + (5 * (2 * sum(x < value for x in cohort) + cohort.count(value))) // (2 * len(cohort))


def oracle_segment(r, f, m):
    if r in (4, 5):
        if f in (4, 5):
            return "champions" if m in (4, 5) else "recent_repeat"
        return "recent_buyers"
    if r in (1, 2):
        if m in (4, 5):
            return "less_recent_high_value"
        return "less_recent_repeat" if f in (4, 5) else "less_recent_buyers"
    return "mid_recency_repeat" if f in (4, 5) else "mid_recency"


def assert_oracle(items):
    r = [-i["rfm"]["recency_days"] for i in items]
    f = [i["rfm"]["frequency"] for i in items]
    m = [Decimal(i["rfm"]["monetary"]) for i in items]
    for index, item in enumerate(items):
        scores = tuple(oracle_score(v[index], v) for v in (r, f, m))
        assert item["scores"] == {
            "recency": scores[0],
            "frequency": scores[1],
            "monetary": scores[2],
            "total": sum(scores),
            "code": "".join(map(str, scores)),
        }
        assert item["segment"] == oracle_segment(*scores)
        assert item["cohort_size"] == len(items)


def assert_reconciliation(summary, items):
    with localcontext() as ctx:
        ctx.prec = 100
        assert summary["cohort_size"] == len(items)
        assert summary["sale_orders"] == sum(i["rfm"]["frequency"] for i in items)
        assert Decimal(summary["net_revenue"]) == sum(Decimal(i["rfm"]["monetary"]) for i in items)
        assert [b["segment"] for b in summary["segments"]] == [s.value for s in Segment]
        for b in summary["segments"]:
            subset = [i for i in items if i["segment"] == b["segment"]]
            assert b["customer_count"] == len(subset)
            assert b["sale_orders"] == sum(i["rfm"]["frequency"] for i in subset)
            assert Decimal(b["net_revenue"]) == sum(Decimal(i["rfm"]["monetary"]) for i in subset)


def test_all_125_score_combinations_match_exhaustive_policy(rfm_engine):
    combinations = list(product(range(1, 6), repeat=3))
    inputs = values(
        column("r", Integer), column("f", Integer), column("m", Integer), name="inputs"
    ).data(combinations)
    c = inputs.c
    with rfm_engine.connect() as connection:
        results = connection.execute(
            select(c.r, c.f, c.m, segment_expression(c.r, c.f, c.m)).select_from(inputs)
        ).all()
    assert len(results) == 125
    assert {row[3] for row in results} == {s.value for s in Segment}
    for r, f, m, name in results:
        assert name == oracle_segment(r, f, m)


def test_sample_singleton_neutral_and_exact(http):
    result = get(http)
    assert result["feature_version"] == "rfm-v1"
    assert result["scoring_version"] == "rfm-midrank-v1"
    assert result["next_cursor"] is None
    item = result["items"][0]
    assert item["rfm"] == {"recency_days": 3, "frequency": 1, "monetary": "15.2500"}
    assert item["scores"]["code"] == "333"
    assert item["scores"]["total"] == 9
    assert item["segment"] == "mid_recency"
    assert get(http, suffix="/" + item["customer_id"])["customer"] == item
    assert_reconciliation(get(http, suffix="/summary"), [item])


@pytest.mark.parametrize("country", [None, "UK", "France"])
def test_real_cohort_matches_independent_midrank_oracle(http, varied, country):
    params = {"country": country} if country else {}
    items = get(http, varied, window=WIDE, limit=100, **params)["items"]
    assert len(items) == (20 if country is None else 13 if country == "UK" else 7)
    assert_oracle(items)
    assert_reconciliation(get(http, varied, "/summary", window=WIDE, **params), items)
    features = http.get(
        f"/api/v1/datasets/{varied}/customer-features", params=WIDE | params | {"limit": 100}
    ).json()["items"]
    assert [{k: i[k] for k in f} for i, f in zip(items, features, strict=True)] == features


def test_page_size_cursor_and_segment_filter_do_not_change_scores(http, varied):
    complete = get(http, varied, window=WIDE, limit=100)["items"]
    page = get(http, varied, window=WIDE, limit=2)
    actual = page["items"]
    while page["next_cursor"]:
        page = get(http, varied, window=WIDE, limit=3, cursor=page["next_cursor"])
        actual += page["items"]
    assert actual == complete
    for segment in Segment:
        expected = [i for i in complete if i["segment"] == segment.value]
        page = get(http, varied, window=WIDE, segment=segment.value, limit=1)
        filtered = page["items"]
        while page["next_cursor"]:
            page = get(
                http,
                varied,
                window=WIDE,
                segment=segment.value,
                limit=2,
                cursor=page["next_cursor"],
            )
            filtered += page["items"]
        assert filtered == expected
    for item in complete:
        assert get(http, varied, "/" + item["customer_id"], window=WIDE)["customer"] == item


def test_all_tied_across_pages(http):
    first = get(http, SCALE, limit=100)
    last = get(http, SCALE, limit=100, cursor=first["next_cursor"])
    items = first["items"] + last["items"]
    assert len(items) == len({i["customer_id"] for i in items}) == 123
    assert last["next_cursor"] is None
    assert {i["scores"]["code"] for i in items} == {"333"}
    assert {i["cohort_size"] for i in items} == {123}
    assert_reconciliation(get(http, SCALE, "/summary"), items)


def test_exact_negative_and_zero_revenue(http):
    items = get(http, MIX)["items"]
    assert len(items) == 2
    assert {Decimal(i["rfm"]["monetary"]) for i in items} == {Decimal("-1.1"), Decimal(0)}
    assert_oracle(items)
    assert_reconciliation(get(http, MIX, "/summary"), items)


def test_large_decimal_precision(http):
    items = get(http, PRECISION)["items"]
    assert len(items) == 1
    assert len(Decimal(items[0]["rfm"]["monetary"]).as_tuple().digits) > 28
    assert_reconciliation(get(http, PRECISION, "/summary"), items)


@pytest.mark.parametrize(
    "slug,params",
    [
        ("rfm-empty", {}),
        (MIX, {"country": "Nowhere"}),
        (MIX, {"start": "2025-01-02", "end": "2025-01-03", "country": "France"}),
    ],
)
def test_empty_cohort_preserves_all_buckets(http, slug, params):
    items = get(http, slug, **params)["items"]
    assert not items
    assert_reconciliation(get(http, slug, "/summary", **params), [])


@pytest.mark.parametrize("external", ["source-return-only", "source-inactive", "source-empty"])
def test_ineligible_detail_not_found(http, rfm_engine, external):
    assert (
        http.get(url(MIX, "/" + id_for(rfm_engine, MIX, external)), params=WINDOW).status_code
        == 404
    )


def test_dataset_isolation_and_missing_dataset(http, rfm_engine):
    key = id_for(rfm_engine, OTHER, "source-alice")
    assert http.get(url(MIX, "/" + key), params=WINDOW).status_code == 404
    for suffix in ("", "/summary", "/1"):
        assert http.get(url("does-not-exist", suffix), params=WINDOW).status_code == 404


def test_cursor_scope_rejects_other_filters_datasets_and_resource(http, varied):
    cursor = get(http, varied, window=WIDE, limit=1)["next_cursor"]
    for slug, params in [
        (varied, WIDE | {"country": "France"}),
        (varied, WIDE | {"segment": "mid_recency"}),
        (varied, WIDE | {"end": "2025-01-10"}),
        (OTHER, WIDE),
    ]:
        assert http.get(url(slug), params=params | {"cursor": cursor}).status_code == 400
    feature_url = f"/api/v1/datasets/{varied}/customer-features"
    assert http.get(feature_url, params=WIDE | {"cursor": cursor}).status_code == 400
    other_cursor = http.get(feature_url, params=WIDE | {"limit": 1}).json()["next_cursor"]
    assert http.get(url(varied), params=WIDE | {"cursor": other_cursor}).status_code == 400
    assert http.get(url(varied), params=WIDE | {"cursor": "malformed"}).status_code == 400


def test_cutoff_excludes_future_sale_and_ranks_change_only_with_new_window(http, varied):
    old = get(http, varied, window=WIDE, limit=100)["items"]
    new = get(http, varied, window=WIDE | {"end": "2025-01-12"}, limit=100)["items"]
    assert old != new
    assert_oracle(old)
    assert_oracle(new)
    assert sum(Decimal(i["rfm"]["monetary"]) for i in new) - sum(
        Decimal(i["rfm"]["monetary"]) for i in old
    ) == Decimal("9999")


@pytest.mark.parametrize("suffix", ["", "/summary"])
def test_fixed_select_count(http, rfm_engine, suffix):
    statements = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith(("SELECT", "WITH")):
            statements.append(statement)

    event.listen(rfm_engine, "before_cursor_execute", capture)
    try:
        get(http, SCALE, suffix, **({"limit": 100} if not suffix else {}))
    finally:
        event.remove(rfm_engine, "before_cursor_execute", capture)
    assert len(statements) == 2
