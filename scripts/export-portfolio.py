"""Build public-only synthetic evidence. No database, secrets, or input files."""

import json
import argparse
import csv
import io
import random
from collections import Counter, defaultdict
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace

from retailiq_api.ml import model as churn
from retailiq_api.ml.workflow import DEMO_PLAN, DEMO_AS_OF
from retailiq_api.recommendations import model as recommend
from retailiq_api.recommendations.workflow import (
    DEMO_PLAN as REC_PLAN,
    PRODUCTS,
    demo_csv,
)
from retailiq_api.value import model as value

ROOT = Path(__file__).resolve().parents[1]
CATEGORIES = ("Coffee", "Tea", "Stationery")
SEGMENTS = (
    "Champions",
    "Recent repeat",
    "Recent buyers",
    "Less recent high value",
    "Less recent repeat",
    "Less recent buyers",
    "Mid recency repeat",
    "Mid recency",
)


def synthetic_ledger():
    rng = random.Random(41837)
    rows = []
    for cutoff in (DEMO_PLAN.train, DEMO_PLAN.validation, DEMO_PLAN.test, DEMO_AS_OF):
        for customer in range(240):
            group = customer % 3
            recency = rng.randint(1, 49)
            frequency = rng.randint(1, 8)
            preferred = group * 5
            for j in range(frequency):
                day = cutoff - timedelta(days=recency + j)
                items = rng.sample(range(preferred, preferred + 5), rng.randint(1, 3))
                order = len(rows) + 1
                for item in items:
                    units = rng.randint(1, 3)
                    cents = (8 + item * 2) * 100 + 50
                    rows.append((day, customer, order, item, units, cents))
                    if rng.random() < 0.035 and day + timedelta(days=1) < cutoff:
                        rows.append(
                            (
                                day + timedelta(days=1),
                                customer,
                                -len(rows) - 1,
                                item,
                                -1,
                                cents,
                            )
                        )
            if cutoff != DEMO_AS_OF and rng.random() < max(
                0.12, min(0.92, 0.67 + 0.055 * frequency - 0.012 * recency)
            ):
                day = cutoff + timedelta(days=rng.randrange(30))
                order = len(rows) + 1
                for item in rng.sample(
                    range(preferred, preferred + 5), rng.randint(1, 3)
                ):
                    rows.append(
                        (
                            day,
                            customer,
                            order,
                            item,
                            rng.randint(1, 4),
                            (8 + item * 2) * 100 + 50,
                        )
                    )
    return rows


def scoped(rows, start, end):
    return [r for r in rows if start <= r[0] < end]


def facts(rows, start, end):
    grouped = defaultdict(list)
    for r in scoped(rows, start, end):
        grouped[r[1]].append(r)
    result = {}
    for customer, lines in grouped.items():
        sales = [r for r in lines if r[4] > 0]
        if not sales:
            continue
        result[customer] = {
            "id": f"C-{customer + 1:03d}",
            "recency": (end - max(r[0] for r in sales)).days,
            "frequency": len({r[2] for r in sales}),
            "gross": sum(r[4] * r[5] for r in sales),
            "net": sum(r[4] * r[5] for r in lines),
        }
    return result


def vector(row):
    return churn.vector(
        SimpleNamespace(
            recency_days=row["recency"],
            frequency=row["frequency"],
            monetary=row["net"] / 100,
        )
    )


def examples(rows, cutoff):
    cohort = facts(rows, cutoff - timedelta(days=60), cutoff)
    future = defaultdict(int)
    for r in scoped(rows, cutoff, cutoff + timedelta(days=30)):
        if r[4] > 0:
            future[r[1]] += r[4] * r[5]
    return (
        [(vector(r), int(not future[c])) for c, r in sorted(cohort.items())],
        [
            (vector(r), r["gross"] / 200, future[c] / 100)
            for c, r in sorted(cohort.items())
        ],
    )


def scores(cohort):
    for field, reverse in (("recency", True), ("frequency", False), ("net", False)):
        counts = Counter(r[field] for r in cohort.values())
        rank = 0
        mapping = {}
        for val in sorted(counts, reverse=reverse):
            mapping[val] = 1 + (5 * (2 * rank + counts[val])) // (2 * len(cohort))
            rank += counts[val]
        for r in cohort.values():
            r[field + "_score"] = mapping[r[field]]
    for r in cohort.values():
        a, b, c = (r[field + "_score"] for field in ("recency", "frequency", "net"))
        i = (
            0
            if a >= 4 and b >= 4 and c >= 4
            else 1
            if a >= 4 and b >= 4
            else 2
            if a >= 4
            else 3
            if a <= 2 and c >= 4
            else 4
            if a <= 2 and b >= 4
            else 5
            if a <= 2
            else 6
            if b >= 4
            else 7
        )
        r["segment"] = SEGMENTS[i]


def tally(rows):
    sale = [r for r in rows if r[4] > 0]
    gross = sum(r[4] * r[5] for r in sale)
    returns = -sum(r[4] * r[5] for r in rows if r[4] < 0)
    return {
        "gross": gross,
        "returns": returns,
        "net": gross - returns,
        "orders": len({r[2] for r in sale}),
        "customers": len({r[1] for r in sale}),
        "units": sum(r[4] for r in sale),
    }


def build():
    rows = synthetic_ledger()
    splits = [
        examples(rows, c)
        for c in (DEMO_PLAN.train, DEMO_PLAN.validation, DEMO_PLAN.test)
    ]
    cm = churn.train("portfolio-demo", 1, "GBP", DEMO_PLAN, *(s[0] for s in splits))
    vm = value.train("portfolio-demo", 1, "GBP", DEMO_PLAN, *(s[1] for s in splits))
    demo_rows = list(csv.DictReader(io.StringIO(demo_csv().decode())))

    def rec_rows(start, end):
        return [
            (
                r["order_id"],
                r["customer_id"] or None,
                int(r["product_id"].split("-")[-1]) + 1,
            )
            for r in demo_rows
            if start <= date.fromisoformat(r["ordered_at"][:10]) < end
        ]

    rm = recommend.fit(
        "portfolio-recommendations",
        2,
        REC_PLAN,
        rec_rows(REC_PLAN.start, REC_PLAN.cutoff),
        rec_rows(REC_PLAN.cutoff, REC_PLAN.observed_through),
    )
    ranker = recommend.Ranker.from_model(rm)
    affinity = [
        {
            "product": name,
            "related": [
                {
                    "name": PRODUCTS[i - 1],
                    "score": sc,
                    "mode": "Affinity" if source else "Popularity",
                }
                for i, sc, source in ranker.rank({idx + 1})
            ],
        }
        for idx, name in enumerate(PRODUCTS)
    ]
    periods = []
    for days in (30, 60, 90):
        start = DEMO_AS_OF - timedelta(days=days)
        lines = scoped(rows, start, DEMO_AS_OF)
        cohort = facts(rows, start, DEMO_AS_OF)
        scores(cohort)
        products = [
            {
                "id": i + 1,
                "name": name,
                "category": CATEGORIES[i // 5],
                **tally([r for r in lines if r[3] == i]),
            }
            for i, name in enumerate(PRODUCTS)
        ]
        periods.append(
            {
                "days": days,
                "start": start.isoformat(),
                "end": DEMO_AS_OF.isoformat(),
                "metrics": tally(lines),
                "previous": tally(scoped(rows, start - timedelta(days=days), start)),
                "weeks": [
                    {
                        "date": (start + timedelta(days=i)).isoformat(),
                        **tally(
                            scoped(
                                lines,
                                start + timedelta(days=i),
                                min(DEMO_AS_OF, start + timedelta(days=i + 7)),
                            )
                        ),
                    }
                    for i in range(0, days, 7)
                ],
                "products": sorted(products, key=lambda r: -r["net"]),
                "segments": [
                    {
                        "name": s,
                        "count": sum(r["segment"] == s for r in cohort.values()),
                        "net": sum(
                            r["net"] for r in cohort.values() if r["segment"] == s
                        ),
                    }
                    for s in SEGMENTS
                ],
                "customers": sorted(cohort.values(), key=lambda r: -r["net"]),
            }
        )
    model_cohort = facts(rows, DEMO_AS_OF - timedelta(days=60), DEMO_AS_OF)
    scores(model_cohort)
    for c, r in model_cohort.items():
        r["risk"] = churn.probability(cm.parameters, vector(r))
        r["predicted"] = value.estimate(
            vm.parameters, vm.target_mean, vm.target_scale, vector(r)
        )
    return {
        "version": 1,
        "data_kind": "synthetic",
        "currency": "GBP",
        "as_of": DEMO_AS_OF.isoformat(),
        "periods": periods,
        "models": {
            "churn": cm.test.model_dump(),
            "threshold": cm.threshold,
            "value": vm.test.model_dump(),
            "recommendations": rm.test.model_dump(),
            "affinity": affinity,
            "customers": sorted(model_cohort.values(), key=lambda r: -r["risk"]),
        },
    }


def verify(payload):
    assert payload["data_kind"] == "synthetic"
    assert len(payload["periods"]) == 3
    models = payload["models"]
    assert models["churn"]["n"] == 240 and models["value"]["n"] == 240
    assert models["recommendations"]["customers"] == 123
    assert all(
        0 <= row["risk"] <= 1 and row["predicted"] >= 0 for row in models["customers"]
    )
    for period in payload["periods"]:
        metrics = period["metrics"]
        assert metrics["gross"] - metrics["returns"] == metrics["net"]
        for key in ("net", "gross", "returns", "units"):
            assert sum(item[key] for item in period["products"]) == metrics[key]
            assert sum(item[key] for item in period["weeks"]) == metrics[key]
        assert sum(item["count"] for item in period["segments"]) == metrics["customers"]
        assert sum(item["net"] for item in period["segments"]) == sum(
            item["net"] for item in period["customers"]
        )
        assert len({row["id"] for row in period["customers"]}) == metrics["customers"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify checked-in snapshot deterministically",
    )
    args = parser.parse_args()
    payload = build()
    verify(payload)
    path = ROOT / "demo" / "snapshot.json"

    def rounded(value):
        if isinstance(value, float):
            return round(value, 10)
        if isinstance(value, dict):
            return {k: rounded(v) for k, v in value.items()}
        if isinstance(value, list):
            return [rounded(v) for v in value]
        return value

    output = json.dumps(rounded(payload), separators=(",", ":"), allow_nan=False) + "\n"
    if args.check:
        if path.read_bytes() != output.encode():
            raise SystemExit(
                "Snapshot is stale: regenerate with scripts/export-portfolio.py"
            )
    else:
        path.write_bytes(output.encode())
    print(f"[PASS] Synthetic snapshot verified: {path.stat().st_size} bytes")


if __name__ == "__main__":
    main()
